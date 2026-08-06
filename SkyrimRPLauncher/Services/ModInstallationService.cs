using System.IO;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Models.Mods;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class ModInstallationService : IModInstallationService
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNameCaseInsensitive = true,
        WriteIndented = true
    };

    private readonly IModDownloadService _download;
    private readonly IModPackageService _packages;
    private readonly IModValidationService _validation;
    private readonly IModQuarantineService _quarantine;
    private readonly IPluginLoadOrderService _loadOrder;
    private readonly IModStateService _state;
    private readonly IHttpClientFactory _httpFactory;
    private readonly ILoggingService _logger;

    public ModInstallationService(
        IModDownloadService download,
        IModPackageService packages,
        IModValidationService validation,
        IModQuarantineService quarantine,
        IPluginLoadOrderService loadOrder,
        IModStateService state,
        IHttpClientFactory httpFactory,
        ILoggingService logger)
    {
        _download = download;
        _packages = packages;
        _validation = validation;
        _quarantine = quarantine;
        _loadOrder = loadOrder;
        _state = state;
        _httpFactory = httpFactory;
        _logger = logger;
    }

    public async Task<ModSyncResult> RecoverIncompleteTransactionAsync(
        string skyrimPath, CancellationToken cancellationToken = default)
    {
        var tx = await _state.LoadActiveTransactionAsync(cancellationToken).ConfigureAwait(false);
        if (tx is null)
            return ModSyncResult.Ok("Nenhuma transação pendente.");

        if (tx.Phase is ModTransactionPhase.Completed)
        {
            await _state.ClearActiveTransactionAsync(cancellationToken).ConfigureAwait(false);
            return ModSyncResult.Ok("Transação já concluída.");
        }

        _logger.Warning($"Transação incompleta {tx.TransactionId} phase={tx.Phase} — rollback.");
        await RollbackAsync(tx, skyrimPath, cancellationToken).ConfigureAwait(false);
        await _state.ClearActiveTransactionAsync(cancellationToken).ConfigureAwait(false);
        return ModSyncResult.Fail(
            "Transação incompleta detectada. Rollback aplicado. Execute o sync novamente.");
    }

    public async Task<ModSyncResult> ApplyPlanAsync(
        ModSyncPlan plan,
        string skyrimPath,
        IProgress<ModSyncProgress>? progress = null,
        CancellationToken cancellationToken = default)
    {
        if (!plan.IsValid)
            return ModSyncResult.Fail("Plano de sync inválido.", plan.Errors, plan);

        var recovery = await RecoverIncompleteTransactionAsync(skyrimPath, cancellationToken).ConfigureAwait(false);
        if (!recovery.Success && recovery.Message.Contains("Rollback", StringComparison.OrdinalIgnoreCase))
        {
            // rollback feito; continuar com nova transação
        }

        var txId = Guid.NewGuid().ToString("N");
        var tx = new ModTransactionState
        {
            TransactionId = txId,
            Phase = ModTransactionPhase.Preparing,
            Channel = plan.Modlist.Channel,
            ModlistVersion = plan.Modlist.ModlistVersion,
            SkyrimPath = skyrimPath,
            StartedAt = DateTimeOffset.UtcNow
        };
        await _state.SaveActiveTransactionAsync(tx, cancellationToken).ConfigureAwait(false);

        var backupRoot = ModSyncPaths.NewBackupDirectory(txId);
        var stagingRoot = ModSyncPaths.NewStagingDirectory(txId);
        var installed = await _state.LoadAsync(cancellationToken).ConfigureAwait(false);
        var newInstalled = new InstalledModsDocument
        {
            Channel = plan.Modlist.Channel,
            ModlistVersion = plan.Modlist.ModlistVersion,
            InstalledAt = DateTimeOffset.UtcNow,
            Mods = installed.Mods.ToList()
        };

        try
        {
            var workItems = plan.Items
                .Where(i => i.Status is ModSyncStatus.Missing or ModSyncStatus.UpdateRequired or ModSyncStatus.RepairRequired)
                .Where(i => i.Definition is not null)
                .ToList();

            var removeItems = plan.Items.Where(i => i.Status == ModSyncStatus.RemoveRequired).ToList();
            var total = workItems.Count + removeItems.Count;
            var done = 0;
            var repaired = 0;
            var installedCount = 0;
            string? quarantineDir = null;

            foreach (var item in workItems)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var mod = item.Definition!;
                Report(progress, ModSyncUiState.Downloading, $"Baixando {mod.Name} {mod.Version}…", mod.Name, done, total, plan.TotalDownloadBytes);

                tx.Phase = ModTransactionPhase.Downloading;
                await _state.SaveActiveTransactionAsync(tx, cancellationToken).ConfigureAwait(false);

                var cached = await _packages.TryGetCachedPackageAsync(mod.Id, mod.Version, mod.Package.Sha256, cancellationToken)
                    .ConfigureAwait(false);
                string zipPath;
                if (cached is not null)
                {
                    zipPath = cached;
                }
                else
                {
                    var dest = Path.Combine(
                        ModSyncPaths.DownloadsRoot,
                        $"{mod.Id}-{mod.Version}-{mod.Package.Sha256[..Math.Min(12, mod.Package.Sha256.Length)]}.zip");
                    var dl = await _download.DownloadAsync(
                        mod.Distribution.PackageUrl, dest, mod.Package.Sha256, mod.Package.Size, progress, cancellationToken)
                        .ConfigureAwait(false);
                    if (!dl.Success || dl.Path is null)
                        throw new InvalidOperationException(dl.Error ?? $"Falha no download de {mod.Id}");
                    zipPath = dl.Path;
                    await _packages.StorePackageInCacheAsync(zipPath, mod.Id, mod.Version, mod.Package.Sha256, cancellationToken)
                        .ConfigureAwait(false);
                }

                tx.Phase = ModTransactionPhase.ValidatingPackage;
                await _state.SaveActiveTransactionAsync(tx, cancellationToken).ConfigureAwait(false);
                Report(progress, ModSyncUiState.Validating, "Validando pacote…", mod.Name, done, total, plan.TotalDownloadBytes);

                var pkgVal = await _validation.ValidatePackageFileAsync(zipPath, mod.Package.Sha256, mod.Package.Size, cancellationToken)
                    .ConfigureAwait(false);
                if (!pkgVal.Success)
                    throw new InvalidOperationException(pkgVal.Message);

                tx.Phase = ModTransactionPhase.Extracting;
                await _state.SaveActiveTransactionAsync(tx, cancellationToken).ConfigureAwait(false);

                var modStaging = Path.Combine(stagingRoot, mod.Id);
                Directory.CreateDirectory(modStaging);
                var manifest = await FetchManifestAsync(mod, cancellationToken).ConfigureAwait(false)
                               ?? throw new InvalidOperationException($"Manifesto ausente para {mod.Id}");

                var extract = await _packages.ExtractSafeAsync(zipPath, modStaging, manifest, cancellationToken)
                    .ConfigureAwait(false);
                if (!extract.Success)
                    throw new InvalidOperationException(extract.Error ?? "Extração falhou.");

                tx.Phase = ModTransactionPhase.ValidatingFiles;
                await _state.SaveActiveTransactionAsync(tx, cancellationToken).ConfigureAwait(false);
                var filesVal = await _validation.ValidateExtractedFilesAsync(modStaging, manifest, cancellationToken)
                    .ConfigureAwait(false);
                if (!filesVal.Success)
                    throw new InvalidOperationException(string.Join("; ", filesVal.Errors.Take(5)));

                tx.Phase = ModTransactionPhase.BackingUp;
                await _state.SaveActiveTransactionAsync(tx, cancellationToken).ConfigureAwait(false);
                await BackupManagedFilesAsync(skyrimPath, manifest, backupRoot, cancellationToken).ConfigureAwait(false);

                // Remover arquivos obsoletos da versão anterior (somente gerenciados)
                var previous = newInstalled.Mods.FirstOrDefault(m =>
                    string.Equals(m.Id, mod.Id, StringComparison.OrdinalIgnoreCase));
                if (previous is not null)
                {
                    var newRels = manifest.Files.Select(f => ModHashHelper.NormalizeRel(f.RelativePath))
                        .ToHashSet(StringComparer.OrdinalIgnoreCase);
                    foreach (var old in previous.Files)
                    {
                        var rel = ModHashHelper.NormalizeRel(old.RelativePath);
                        if (newRels.Contains(rel))
                            continue;
                        var q = await _quarantine.QuarantineFileAsync(skyrimPath, rel, "arquivo obsoleto da versão anterior", cancellationToken)
                            .ConfigureAwait(false);
                        if (!string.IsNullOrEmpty(q))
                            quarantineDir = q;
                    }
                }

                tx.Phase = ModTransactionPhase.Installing;
                await _state.SaveActiveTransactionAsync(tx, cancellationToken).ConfigureAwait(false);
                Report(progress, item.Status == ModSyncStatus.RepairRequired ? ModSyncUiState.Repairing : ModSyncUiState.Installing,
                    $"Instalando {done + 1} de {total}…", mod.Name, done, total, plan.TotalDownloadBytes);

                await CopyFromStagingAsync(modStaging, skyrimPath, manifest, cancellationToken).ConfigureAwait(false);

                newInstalled.Mods.RemoveAll(m => string.Equals(m.Id, mod.Id, StringComparison.OrdinalIgnoreCase));
                newInstalled.Mods.Add(new InstalledModState
                {
                    Id = mod.Id,
                    Version = mod.Version,
                    PackageSha256 = mod.Package.Sha256,
                    Files = manifest.Files.Select(f => new InstalledModFileState
                    {
                        RelativePath = ModHashHelper.NormalizeRel(f.RelativePath),
                        Sha256 = f.Sha256,
                        Size = f.Size,
                        Mutable = f.Mutable
                    }).ToList()
                });

                if (item.Status == ModSyncStatus.RepairRequired)
                    repaired++;
                else
                    installedCount++;

                tx.CompletedModIds.Add(mod.Id);
                done++;
            }

            foreach (var item in removeItems)
            {
                var prev = newInstalled.Mods.FirstOrDefault(m =>
                    string.Equals(m.Id, item.ModId, StringComparison.OrdinalIgnoreCase));
                if (prev is not null)
                {
                    foreach (var f in prev.Files)
                    {
                        var q = await _quarantine.QuarantineFileAsync(skyrimPath, f.RelativePath, "mod removido da modlist", cancellationToken)
                            .ConfigureAwait(false);
                        if (!string.IsNullOrEmpty(q))
                            quarantineDir = q;
                    }

                    newInstalled.Mods.RemoveAll(m => string.Equals(m.Id, item.ModId, StringComparison.OrdinalIgnoreCase));
                }

                done++;
            }

            // Quarentena de plugins proibidos / não autorizados
            var managedPlugins = plan.Modlist.PluginsTxtOrder
                .Select(p => Path.GetFileName(p.Trim().TrimStart('*')))
                .Where(p => !string.IsNullOrWhiteSpace(p))
                .ToHashSet(StringComparer.OrdinalIgnoreCase)!;

            foreach (var modState in newInstalled.Mods)
            {
                foreach (var f in modState.Files)
                {
                    var name = Path.GetFileName(f.RelativePath);
                    if (name.EndsWith(".esp", StringComparison.OrdinalIgnoreCase) ||
                        name.EndsWith(".esm", StringComparison.OrdinalIgnoreCase) ||
                        name.EndsWith(".esl", StringComparison.OrdinalIgnoreCase))
                        managedPlugins.Add(name);
                }
            }

            var qCount = await _quarantine.QuarantineForbiddenAsync(
                skyrimPath,
                plan.Modlist.ForbiddenFiles,
                plan.Modlist.ForbiddenPlugins,
                managedPlugins,
                cancellationToken).ConfigureAwait(false);

            tx.Phase = ModTransactionPhase.SyncingLoadOrder;
            await _state.SaveActiveTransactionAsync(tx, cancellationToken).ConfigureAwait(false);
            Report(progress, ModSyncUiState.Installing, "Sincronizando ordem de carregamento…", null, done, total, plan.TotalDownloadBytes);
            await _loadOrder.WriteAsync(plan.Modlist.PluginsTxtOrder, cancellationToken).ConfigureAwait(false);
            if (!await _loadOrder.ValidateAsync(plan.Modlist.PluginsTxtOrder, cancellationToken).ConfigureAwait(false))
                throw new InvalidOperationException("Validação de plugins.txt falhou.");

            tx.Phase = ModTransactionPhase.FinalValidation;
            await _state.SaveActiveTransactionAsync(tx, cancellationToken).ConfigureAwait(false);

            await _state.SaveAsync(newInstalled, cancellationToken).ConfigureAwait(false);

            tx.Phase = ModTransactionPhase.Completed;
            await _state.SaveActiveTransactionAsync(tx, cancellationToken).ConfigureAwait(false);
            await _state.ClearActiveTransactionAsync(cancellationToken).ConfigureAwait(false);

            // Limpar staging
            try
            {
                if (Directory.Exists(stagingRoot))
                    Directory.Delete(stagingRoot, recursive: true);
            }
            catch { /* ignore */ }

            Report(progress, ModSyncUiState.Ready, "Mods prontos.", null, total, total, plan.TotalDownloadBytes);

            return new ModSyncResult
            {
                Success = true,
                Message = "Mods prontos.",
                Plan = plan,
                InstalledCount = installedCount,
                RepairedCount = repaired,
                QuarantinedCount = qCount,
                QuarantineDirectory = quarantineDir
            };
        }
        catch (Exception ex)
        {
            _logger.Error("Falha na instalação de mods — iniciando rollback.", ex);
            tx.Phase = ModTransactionPhase.Failed;
            tx.Error = ex.Message;
            await _state.SaveActiveTransactionAsync(tx, cancellationToken).ConfigureAwait(false);

            try
            {
                tx.Phase = ModTransactionPhase.RollingBack;
                await _state.SaveActiveTransactionAsync(tx, cancellationToken).ConfigureAwait(false);
                await RollbackAsync(tx, skyrimPath, cancellationToken).ConfigureAwait(false);
            }
            catch (Exception rex)
            {
                _logger.Error("Rollback falhou.", rex);
            }

            await _state.ClearActiveTransactionAsync(cancellationToken).ConfigureAwait(false);
            Report(progress, ModSyncUiState.Error, ex.Message, null, 0, 0, 0, ex.Message);
            return ModSyncResult.Fail(ex.Message, new[] { ex.Message }, plan);
        }
    }

    private async Task<ModFileManifest?> FetchManifestAsync(ModDefinition mod, CancellationToken cancellationToken)
    {
        var http = _httpFactory.CreateClient("CrowsRpModlist");
        if (!string.IsNullOrWhiteSpace(mod.ManifestUrl))
        {
            var uri = new Uri(mod.ManifestUrl, UriKind.Absolute);
            var allowed = new Uri(ProductionEndpoints.ModlistFeed.TrimEnd('/') + "/");
            if (!string.Equals(uri.Host, allowed.Host, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException($"Host de manifesto não autorizado: {uri.Host}");

            var json = await http.GetStringAsync(uri, cancellationToken).ConfigureAwait(false);
            var manifest = JsonSerializer.Deserialize<ModFileManifest>(json, JsonOpts);
            if (manifest is not null)
            {
                var cache = Path.Combine(ModSyncPaths.ManifestsRoot, mod.Id, mod.Version, "manifest.json");
                Directory.CreateDirectory(Path.GetDirectoryName(cache)!);
                await File.WriteAllTextAsync(cache, json, Encoding.UTF8, cancellationToken).ConfigureAwait(false);
            }

            return manifest;
        }

        var local = Path.Combine(ModSyncPaths.ManifestsRoot, mod.Id, mod.Version, "manifest.json");
        if (File.Exists(local))
        {
            var json = await File.ReadAllTextAsync(local, Encoding.UTF8, cancellationToken).ConfigureAwait(false);
            return JsonSerializer.Deserialize<ModFileManifest>(json, JsonOpts);
        }

        return null;
    }

    private static async Task BackupManagedFilesAsync(
        string skyrimPath, ModFileManifest manifest, string backupRoot, CancellationToken cancellationToken)
    {
        var backupManifest = new List<object>();
        foreach (var entry in manifest.Files)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var rel = ModHashHelper.NormalizeRel(entry.RelativePath);
            var src = Path.Combine(skyrimPath, rel.Replace('/', Path.DirectorySeparatorChar));
            if (!File.Exists(src))
                continue;

            var dest = Path.Combine(backupRoot, rel.Replace('/', Path.DirectorySeparatorChar));
            if (File.Exists(dest))
            {
                var existingHash = await ModHashHelper.Sha256FileAsync(dest, cancellationToken).ConfigureAwait(false);
                var srcHash = await ModHashHelper.Sha256FileAsync(src, cancellationToken).ConfigureAwait(false);
                if (ModHashHelper.EqualsHex(existingHash, srcHash))
                    continue;
            }

            Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
            File.Copy(src, dest, overwrite: true);
            backupManifest.Add(new { relativePath = rel });
        }

        await File.WriteAllTextAsync(
            Path.Combine(backupRoot, "backup-manifest.json"),
            JsonSerializer.Serialize(backupManifest, JsonOpts),
            Encoding.UTF8,
            cancellationToken).ConfigureAwait(false);
    }

    private static async Task CopyFromStagingAsync(
        string stagingRoot, string skyrimPath, ModFileManifest manifest, CancellationToken cancellationToken)
    {
        foreach (var entry in manifest.Files)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var rel = ModHashHelper.NormalizeRel(entry.RelativePath);
            var src = Path.Combine(stagingRoot, rel.Replace('/', Path.DirectorySeparatorChar));
            if (!File.Exists(src))
            {
                if (entry.Required)
                    throw new FileNotFoundException("Arquivo de staging ausente: " + rel);
                continue;
            }

            var dest = Path.Combine(skyrimPath, rel.Replace('/', Path.DirectorySeparatorChar));
            Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
            File.Copy(src, dest, overwrite: true);
        }

        await Task.CompletedTask.ConfigureAwait(false);
    }

    private async Task RollbackAsync(ModTransactionState tx, string skyrimPath, CancellationToken cancellationToken)
    {
        var backupRoot = Path.Combine(ModSyncPaths.BackupsRoot, tx.TransactionId);
        if (!Directory.Exists(backupRoot))
            return;

        foreach (var file in Directory.EnumerateFiles(backupRoot, "*", SearchOption.AllDirectories))
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (string.Equals(Path.GetFileName(file), "backup-manifest.json", StringComparison.OrdinalIgnoreCase))
                continue;

            var rel = Path.GetRelativePath(backupRoot, file).Replace('\\', '/');
            var dest = Path.Combine(skyrimPath, rel.Replace('/', Path.DirectorySeparatorChar));
            Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
            File.Copy(file, dest, overwrite: true);
        }

        await Task.CompletedTask.ConfigureAwait(false);
    }

    private static void Report(
        IProgress<ModSyncProgress>? progress,
        ModSyncUiState state,
        string message,
        string? currentMod,
        int done,
        int total,
        long totalBytes,
        string? error = null)
    {
        progress?.Report(new ModSyncProgress
        {
            State = state,
            Message = message,
            CurrentMod = currentMod,
            CompletedMods = done,
            TotalMods = total,
            TotalDownloadBytes = totalBytes,
            Percent = total > 0 ? 100.0 * done / total : 0,
            Error = error
        });
    }
}
