using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.Json;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class ClientProfileService : IClientProfileService
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNameCaseInsensitive = true,
        WriteIndented = true
    };

    private readonly IConfigurationService _configuration;
    private readonly ILoggingService _logger;

    public ClientProfileService(IConfigurationService configuration, ILoggingService logger)
    {
        _configuration = configuration;
        _logger = logger;
    }

    public async Task<ClientPrepareResult> EnsureReadyAsync(
        string skyrimPath,
        CancellationToken cancellationToken = default)
    {
        var sw = Stopwatch.StartNew();
        ClientProfilePaths.EnsureDirectories();

        try
        {
            return await Task.Run(
                () => PrepareCore(skyrimPath, cancellationToken),
                cancellationToken).ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
            return Fail("Preparação do cliente cancelada.", sw.Elapsed);
        }
        catch (Exception ex)
        {
            _logger.Error("Falha na preparação obrigatória do cliente Crows RP.", ex);
            return Fail("Falha ao preparar o cliente Crows RP. Consulte os logs.", sw.Elapsed, ex.Message);
        }
    }

    /// <summary>Exposto para testes / scripts — valida official/current (ou root informado).</summary>
    public OfficialPackageValidationResult ValidateOfficialClientPackage(string? officialRoot = null)
    {
        var root = string.IsNullOrWhiteSpace(officialRoot)
            ? ClientProfilePaths.OfficialCurrent
            : officialRoot;
        return ClientManifestValidator.ValidateOfficialClientPackage(root);
    }

    private ClientPrepareResult PrepareCore(string skyrimPath, CancellationToken ct)
    {
        var sw = Stopwatch.StartNew();
        if (string.IsNullOrWhiteSpace(skyrimPath) || !Directory.Exists(skyrimPath))
            return Fail("Pasta do Skyrim inválida.", sw.Elapsed);

        var skyrimFull = Path.GetFullPath(skyrimPath.Trim());
        var official = ResolveOfficialRoot();
        if (official is null)
        {
            return Fail(
                "Não foi possível obter o cliente oficial. Verifique a conexão e tente novamente.",
                sw.Elapsed);
        }

        _logger.Info($"Preparação cliente: official={official}");
        _logger.Info($"Preparação cliente: skyrim={skyrimFull}");

        var packageValidation = ClientManifestValidator.ValidateOfficialClientPackage(official, requiredOnly: false, ct);
        if (!packageValidation.Success)
        {
            foreach (var e in packageValidation.Errors.Take(20))
                _logger.Warning($"Official inválido: {e}");
            return Fail(
                packageValidation.Message,
                sw.Elapsed,
                officialRoot: official,
                errors: packageValidation.Errors);
        }

        var entries = ClientManifestValidator.LoadStaticEntries(official);
        if (entries.Count == 0)
            return Fail("Manifesto oficial vazio ou inválido.", sw.Elapsed, officialRoot: official);

        var plan = BuildPlan(skyrimFull, official, entries, ct);
        var identical = plan.Count(p => p.Class == ClientFileClass.Identical);
        var toRepair = plan.Where(p =>
            p.Class is ClientFileClass.Missing or ClientFileClass.Conflict
                or ClientFileClass.Corrupted or ClientFileClass.Foreign).ToList();
        var officialMissing = plan.Where(p => p.Class == ClientFileClass.OfficialMissing).ToList();
        if (officialMissing.Count > 0)
        {
            return Fail(
                "Arquivos oficiais ausentes no pacote.",
                sw.Elapsed,
                officialRoot: official,
                errors: officialMissing.Select(p => p.RelativePath).ToList());
        }

        _logger.Info(
            $"Plano: identical={identical} repair={toRepair.Count} " +
            $"(missing={toRepair.Count(p => p.Class == ClientFileClass.Missing)} " +
            $"conflict={toRepair.Count(p => p.Class is ClientFileClass.Conflict or ClientFileClass.Foreign)} " +
            $"corrupted={toRepair.Count(p => p.Class == ClientFileClass.Corrupted)})");

        string? quarantineDir = null;
        var quarantined = 0;
        var repaired = 0;

        if (toRepair.Count > 0)
        {
            var needQuarantine = toRepair.Where(p =>
                p.DestExists &&
                p.Class is ClientFileClass.Conflict or ClientFileClass.Corrupted or ClientFileClass.Foreign).ToList();
            if (needQuarantine.Count > 0)
            {
                quarantineDir = ClientProfilePaths.NewQuarantineDirectory();
                quarantined = QuarantineConflicts(skyrimFull, quarantineDir, needQuarantine, ct);
                _logger.Info($"Quarentena criada: {quarantineDir} ({quarantined} arquivos)");
            }

            foreach (var item in toRepair)
            {
                ct.ThrowIfCancellationRequested();
                var src = Path.Combine(official, item.RelativePath);
                var dest = Path.Combine(skyrimFull, item.RelativePath);
                Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
                File.Copy(src, dest, overwrite: true);

                var newHash = ClientManifestValidator.ComputeSha256(dest);
                var newSize = new FileInfo(dest).Length;
                if (!string.Equals(newHash, item.ExpectedSha256, StringComparison.OrdinalIgnoreCase) ||
                    newSize != item.ExpectedSize)
                {
                    return Fail(
                        $"Falha ao reparar {item.RelativePath} (hash/tamanho após cópia).",
                        sw.Elapsed,
                        officialRoot: official,
                        quarantineDirectory: quarantineDir,
                        errors: new[]
                        {
                            $"{item.RelativePath}: expected {item.ExpectedSha256}/{item.ExpectedSize}, got {newHash}/{newSize}"
                        });
                }

                _logger.Info(
                    $"Reparado {item.RelativePath}: oldHash={item.DestSha256 ?? "(ausente)"} " +
                    $"newHash={newHash} size={newSize}");
                repaired++;
            }
        }

        Directory.CreateDirectory(Path.Combine(skyrimFull, "Data", "Platform", "PluginsDev"));
        PurgeStaleCrowsUiFromPluginsDev(skyrimFull);
        PurgeStaleCrowsUiFromPluginsDev(official);

        var finalErrors = ClientManifestValidator.ValidateTree(skyrimFull, entries, requiredOnly: true, ct);
        if (finalErrors.Count > 0)
        {
            foreach (var e in finalErrors.Take(30))
                _logger.Warning($"Validação final falhou: {e}");
            return Fail(
                "Validação final do cliente Crows RP falhou. O jogo não será iniciado.",
                sw.Elapsed,
                officialRoot: official,
                quarantineDirectory: quarantineDir,
                errors: finalErrors);
        }

        WriteInstallState(skyrimFull, official, entries.Count, repaired, identical, quarantined, quarantineDir);
        sw.Stop();
        _logger.Info(
            $"Preparação OK em {sw.ElapsedMilliseconds} ms — repaired={repaired} identical={identical} quarantined={quarantined}");

        return new ClientPrepareResult
        {
            Success = true,
            Message = repaired > 0
                ? $"Cliente Crows RP preparado ({repaired} arquivo(s) reparado(s))."
                : "Cliente Crows RP validado.",
            OfficialRoot = official,
            QuarantineDirectory = quarantineDir,
            RepairedCount = repaired,
            IdenticalCount = identical,
            QuarantinedCount = quarantined,
            Duration = sw.Elapsed
        };
    }

    public string? ResolveOfficialRoot()
    {
        var developerMode = _configuration.Config.DeveloperMode;

        if (developerMode)
        {
            var configured = (_configuration.Config.SkyMpClientPath ?? string.Empty).Trim();
            if (!string.IsNullOrEmpty(configured))
            {
                try
                {
                    var cfgFull = Path.GetFullPath(configured);
                    if (File.Exists(Path.Combine(cfgFull, "manifest.json")))
                        return cfgFull;
                }
                catch
                {
                    // ignore
                }
            }
        }

        if (Directory.Exists(ClientProfilePaths.OfficialCurrent) &&
            File.Exists(Path.Combine(ClientProfilePaths.OfficialCurrent, "manifest.json")))
        {
            return Path.GetFullPath(ClientProfilePaths.OfficialCurrent);
        }

        if (!developerMode)
            return null;

        // Dev only: runtime/client-staging relativo (sem caminho absoluto de workspace)
        var candidates = new List<string>();
        foreach (var baseDir in new[]
                 {
                     AppContext.BaseDirectory,
                     Directory.GetCurrentDirectory(),
                     Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", ".."))
                 })
        {
            try
            {
                candidates.Add(Path.GetFullPath(Path.Combine(baseDir, "runtime", "client-staging")));
            }
            catch
            {
                // ignore
            }
        }

        foreach (var c in candidates.Distinct(StringComparer.OrdinalIgnoreCase))
        {
            if (Directory.Exists(c) && File.Exists(Path.Combine(c, "manifest.json")))
                return Path.GetFullPath(c);
        }

        return null;
    }

    private List<PlanItem> BuildPlan(
        string skyrimRoot,
        string officialRoot,
        List<ClientManifestEntry> entries,
        CancellationToken ct)
    {
        var plan = new List<PlanItem>();
        foreach (var e in entries)
        {
            ct.ThrowIfCancellationRequested();
            if (!ClientManifestValidator.IsSafeRelative(e.RelativeDestination))
                throw new InvalidOperationException($"Destino inseguro no manifesto: {e.RelativeDestination}");

            var src = Path.Combine(officialRoot, e.RelativeDestination);
            var dest = Path.Combine(skyrimRoot, e.RelativeDestination);
            if (!ClientManifestValidator.IsUnderRoot(src, officialRoot) ||
                !ClientManifestValidator.IsUnderRoot(dest, skyrimRoot))
                throw new InvalidOperationException($"Path fora da raiz: {e.RelativeDestination}");

            if (!File.Exists(src))
            {
                plan.Add(new PlanItem
                {
                    RelativePath = e.RelativeDestination,
                    Class = ClientFileClass.OfficialMissing,
                    ExpectedSha256 = e.Sha256,
                    ExpectedSize = e.Size,
                    Required = e.Required
                });
                continue;
            }

            if (!File.Exists(dest))
            {
                plan.Add(new PlanItem
                {
                    RelativePath = e.RelativeDestination,
                    Class = ClientFileClass.Missing,
                    ExpectedSha256 = e.Sha256,
                    ExpectedSize = e.Size,
                    Required = e.Required,
                    DestExists = false
                });
                continue;
            }

            try
            {
                var destHash = ClientManifestValidator.ComputeSha256(dest);
                var destSize = new FileInfo(dest).Length;
                var identical =
                    destSize == e.Size &&
                    string.Equals(destHash, e.Sha256, StringComparison.OrdinalIgnoreCase);

                ClientFileClass cls;
                if (identical)
                    cls = ClientFileClass.Identical;
                else if (IsLikelyForeignClient(e.RelativeDestination, destSize))
                    cls = ClientFileClass.Foreign;
                else
                    cls = ClientFileClass.Conflict;

                plan.Add(new PlanItem
                {
                    RelativePath = e.RelativeDestination,
                    Class = cls,
                    ExpectedSha256 = e.Sha256,
                    ExpectedSize = e.Size,
                    Required = e.Required,
                    DestExists = true,
                    DestSha256 = destHash,
                    DestSize = destSize
                });
            }
            catch (Exception)
            {
                plan.Add(new PlanItem
                {
                    RelativePath = e.RelativeDestination,
                    Class = ClientFileClass.Corrupted,
                    ExpectedSha256 = e.Sha256,
                    ExpectedSize = e.Size,
                    Required = e.Required,
                    DestExists = true
                });
            }
        }

        return plan;
    }

    private static bool IsLikelyForeignClient(string relativePath, long size)
    {
        var n = relativePath.Replace('\\', '/');
        if (n.EndsWith("skymp5-client.js", StringComparison.OrdinalIgnoreCase) && size is > 2_000_000 or < 500_000)
            return true;
        return false;
    }

    private int QuarantineConflicts(
        string skyrimRoot,
        string quarantineDir,
        List<PlanItem> conflicts,
        CancellationToken ct)
    {
        var manifestEntries = new List<object>();
        var count = 0;
        foreach (var item in conflicts)
        {
            ct.ThrowIfCancellationRequested();
            var dest = Path.Combine(skyrimRoot, item.RelativePath);
            if (!File.Exists(dest))
                continue;

            var target = Path.Combine(quarantineDir, item.RelativePath);
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            var fi = new FileInfo(dest);
            var reason = item.Class switch
            {
                ClientFileClass.Foreign => "FOREIGN_OR_CONFLICT",
                ClientFileClass.Corrupted => "CORRUPTED",
                _ => "REPLACED_BY_OFFICIAL"
            };

            File.Move(dest, target);
            try
            {
                File.SetLastWriteTimeUtc(target, fi.LastWriteTimeUtc);
            }
            catch
            {
                // best-effort
            }

            var qHash = ClientManifestValidator.ComputeSha256(target);
            manifestEntries.Add(new
            {
                relativePath = item.RelativePath.Replace('\\', '/'),
                originalPath = dest,
                originalSize = item.DestSize ?? fi.Length,
                originalSha256 = item.DestSha256 ?? qHash,
                quarantineSha256 = qHash,
                lastWriteTimeUtc = fi.LastWriteTimeUtc.ToString("o"),
                reason,
                classification = item.Class.ToString()
            });
            count++;
            _logger.Info(
                $"Quarentena {item.RelativePath}: class={item.Class} hash={item.DestSha256} size={item.DestSize}");
        }

        var quarantineManifest = new
        {
            createdAtUtc = DateTime.UtcNow.ToString("o"),
            skyrimPath = skyrimRoot,
            reason = "STATIC_REPAIR",
            files = manifestEntries
        };
        File.WriteAllText(
            Path.Combine(quarantineDir, "quarantine-manifest.json"),
            JsonSerializer.Serialize(quarantineManifest, JsonOpts),
            new UTF8Encoding(false));
        return count;
    }

    /// <summary>
    /// SkyMP carrega Plugins e PluginsDev. Um crows-ui-client.js órfão em PluginsDev
    /// sobe uma segunda instância (geralmente antiga) que destrói overlays one-shot
    /// (L, menu Interagir) enquanto o HUD contínuo sobrevive.
    /// </summary>
    private void PurgeStaleCrowsUiFromPluginsDev(string root)
    {
        try
        {
            var dir = Path.Combine(root, "Data", "Platform", "PluginsDev");
            Directory.CreateDirectory(dir);
            var stale = Path.Combine(dir, "crows-ui-client.js");
            if (!File.Exists(stale)) return;
            File.Delete(stale);
            _logger.Info($"Removido plugin órfão de PluginsDev: {stale}");
        }
        catch (Exception ex)
        {
            _logger.Warning($"Não foi possível limpar PluginsDev/crows-ui-client.js: {ex.Message}");
        }
    }

    private void WriteInstallState(
        string skyrim,
        string official,
        int total,
        int repaired,
        int identical,
        int quarantined,
        string? quarantineDir)
    {
        var state = new
        {
            status = "Ready",
            preparedAtUtc = DateTime.UtcNow.ToString("o"),
            skyrimPath = skyrim,
            officialRoot = official,
            totalManifestEntries = total,
            repaired,
            identical,
            quarantined,
            quarantineDirectory = quarantineDir
        };
        File.WriteAllText(
            ClientProfilePaths.InstallStateFile,
            JsonSerializer.Serialize(state, JsonOpts),
            new UTF8Encoding(false));
    }

    private static ClientPrepareResult Fail(
        string message,
        TimeSpan duration,
        string? detail = null,
        string? officialRoot = null,
        string? quarantineDirectory = null,
        IReadOnlyList<string>? errors = null) =>
        new()
        {
            Success = false,
            Message = message,
            OfficialRoot = officialRoot,
            QuarantineDirectory = quarantineDirectory,
            Duration = duration,
            Errors = errors ?? (detail is null ? Array.Empty<string>() : new[] { detail })
        };

    private sealed class PlanItem
    {
        public string RelativePath { get; init; } = string.Empty;
        public ClientFileClass Class { get; init; }
        public string ExpectedSha256 { get; init; } = string.Empty;
        public long ExpectedSize { get; init; }
        public bool Required { get; init; }
        public bool DestExists { get; init; }
        public string? DestSha256 { get; init; }
        public long? DestSize { get; init; }
    }
}
