using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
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
                "Pacote oficial do cliente Crows RP não encontrado. " +
                "Configure SkyMpClientPath ou sincronize runtime/client-staging para " +
                ClientProfilePaths.OfficialCurrent + ".",
                sw.Elapsed);
        }

        _logger.Info($"Preparação cliente: official={official}");
        _logger.Info($"Preparação cliente: skyrim={skyrimFull}");

        var entries = LoadManifest(official);
        if (entries.Count == 0)
            return Fail("Manifesto oficial vazio ou inválido.", sw.Elapsed, officialRoot: official);

        // Validar pacote oficial (fonte)
        var officialErrors = ValidateTree(official, entries, requiredOnly: false, ct);
        if (officialErrors.Count > 0)
        {
            foreach (var e in officialErrors.Take(20))
                _logger.Warning($"Official inválido: {e}");
            return Fail(
                "Pacote oficial do cliente está inconsistente (hash/tamanho).",
                sw.Elapsed,
                officialRoot: official,
                errors: officialErrors);
        }

        var plan = BuildPlan(skyrimFull, official, entries, ct);
        var identical = plan.Count(p => p.Class == ClientFileClass.Identical);
        var toRepair = plan.Where(p => p.Class is ClientFileClass.Missing or ClientFileClass.Conflict).ToList();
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
            $"conflict={toRepair.Count(p => p.Class == ClientFileClass.Conflict)})");

        string? backupDir = null;
        var backedUp = 0;
        var repaired = 0;

        if (toRepair.Count > 0)
        {
            var needBackup = toRepair.Where(p => p.Class == ClientFileClass.Conflict && p.DestExists).ToList();
            if (needBackup.Count > 0)
            {
                backupDir = ClientProfilePaths.NewBackupDirectory();
                backedUp = BackupConflicts(skyrimFull, backupDir, needBackup, ct);
                _logger.Info($"Backup criado: {backupDir} ({backedUp} arquivos)");
            }

            foreach (var item in toRepair)
            {
                ct.ThrowIfCancellationRequested();
                var src = Path.Combine(official, item.RelativePath);
                var dest = Path.Combine(skyrimFull, item.RelativePath);
                Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
                File.Copy(src, dest, overwrite: true);

                var newHash = ComputeSha256(dest);
                var newSize = new FileInfo(dest).Length;
                if (!string.Equals(newHash, item.ExpectedSha256, StringComparison.OrdinalIgnoreCase) ||
                    newSize != item.ExpectedSize)
                {
                    return Fail(
                        $"Falha ao reparar {item.RelativePath} (hash/tamanho após cópia).",
                        sw.Elapsed,
                        officialRoot: official,
                        backupDirectory: backupDir,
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

        // PluginsDev (vazio) — usado por workflows SkyMP
        Directory.CreateDirectory(Path.Combine(skyrimFull, "Data", "Platform", "PluginsDev"));

        // Validação final — arquivos obrigatórios
        var finalErrors = ValidateTree(skyrimFull, entries, requiredOnly: true, ct);
        if (finalErrors.Count > 0)
        {
            foreach (var e in finalErrors.Take(30))
                _logger.Warning($"Validação final falhou: {e}");
            return Fail(
                "Validação final do cliente Crows RP falhou. O jogo não será iniciado.",
                sw.Elapsed,
                officialRoot: official,
                backupDirectory: backupDir,
                errors: finalErrors);
        }

        WriteInstallState(skyrimFull, official, entries.Count, repaired, identical, backedUp, backupDir);
        sw.Stop();
        _logger.Info(
            $"Preparação OK em {sw.ElapsedMilliseconds} ms — repaired={repaired} identical={identical} backedUp={backedUp}");

        return new ClientPrepareResult
        {
            Success = true,
            Message = repaired > 0
                ? $"Cliente Crows RP preparado ({repaired} arquivo(s) reparado(s))."
                : "Cliente Crows RP validado.",
            OfficialRoot = official,
            BackupDirectory = backupDir,
            RepairedCount = repaired,
            IdenticalCount = identical,
            BackedUpCount = backedUp,
            Duration = sw.Elapsed
        };
    }

    private string? ResolveOfficialRoot()
    {
        // 1) Override explícito (testes / config)
        var configured = (_configuration.Config.SkyMpClientPath ?? string.Empty).Trim();
        if (!string.IsNullOrEmpty(configured))
        {
            var cfgFull = Path.GetFullPath(configured);
            if (File.Exists(Path.Combine(cfgFull, "manifest.json")))
                return cfgFull;
        }

        var candidates = new List<string>();

        // 2) Cache LocalAppData (jogadores)
        candidates.Add(ClientProfilePaths.OfficialCurrent);

        // 3) Dev: runtime/client-staging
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

        const string workspaceStaging = @"c:\Projeto SKYRP\runtime\client-staging";
        candidates.Add(workspaceStaging);

        foreach (var c in candidates.Distinct(StringComparer.OrdinalIgnoreCase))
        {
            if (Directory.Exists(c) && File.Exists(Path.Combine(c, "manifest.json")))
                return Path.GetFullPath(c);
        }

        return null;
    }

    private static List<ClientManifestEntry> LoadManifest(string officialRoot)
    {
        var path = Path.Combine(officialRoot, "manifest.json");
        var json = File.ReadAllText(path, Encoding.UTF8);
        using var doc = JsonDocument.Parse(json);
        List<ClientManifestEntry> entries;
        if (doc.RootElement.ValueKind == JsonValueKind.Array)
        {
            entries = JsonSerializer.Deserialize<List<ClientManifestEntry>>(json, JsonOpts) ?? new();
        }
        else
        {
            var wrapped = JsonSerializer.Deserialize<ClientManifestDocument>(json, JsonOpts);
            entries = wrapped?.Files ?? new();
        }

        return entries
            .Where(e => !string.IsNullOrWhiteSpace(e.RelativeDestination))
            .Select(e =>
            {
                e.RelativeDestination = NormalizeRel(e.RelativeDestination);
                e.Sha256 = (e.Sha256 ?? string.Empty).Trim().ToUpperInvariant();
                return e;
            })
            .Where(e => !string.Equals(e.RelativeDestination, "manifest.json", StringComparison.OrdinalIgnoreCase))
            .ToList();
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
            if (!IsSafeRelative(e.RelativeDestination))
                throw new InvalidOperationException($"Destino inseguro no manifesto: {e.RelativeDestination}");

            var src = Path.Combine(officialRoot, e.RelativeDestination);
            var dest = Path.Combine(skyrimRoot, e.RelativeDestination);
            if (!IsUnderRoot(src, officialRoot) || !IsUnderRoot(dest, skyrimRoot))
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

            var destHash = ComputeSha256(dest);
            var destSize = new FileInfo(dest).Length;
            var identical =
                destSize == e.Size &&
                string.Equals(destHash, e.Sha256, StringComparison.OrdinalIgnoreCase);

            plan.Add(new PlanItem
            {
                RelativePath = e.RelativeDestination,
                Class = identical ? ClientFileClass.Identical : ClientFileClass.Conflict,
                ExpectedSha256 = e.Sha256,
                ExpectedSize = e.Size,
                Required = e.Required,
                DestExists = true,
                DestSha256 = destHash,
                DestSize = destSize
            });
        }

        return plan;
    }

    private int BackupConflicts(
        string skyrimRoot,
        string backupDir,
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

            var backupTarget = Path.Combine(backupDir, item.RelativePath);
            Directory.CreateDirectory(Path.GetDirectoryName(backupTarget)!);
            var fi = new FileInfo(dest);
            File.Copy(dest, backupTarget, overwrite: false);
            var bh = ComputeSha256(backupTarget);
            if (!string.Equals(bh, item.DestSha256, StringComparison.OrdinalIgnoreCase))
                throw new IOException($"Backup hash mismatch: {item.RelativePath}");

            try
            {
                File.SetLastWriteTimeUtc(backupTarget, fi.LastWriteTimeUtc);
            }
            catch
            {
                // best-effort
            }

            manifestEntries.Add(new
            {
                relativePath = item.RelativePath,
                originalSize = item.DestSize,
                originalSha256 = item.DestSha256,
                lastWriteTimeUtc = fi.LastWriteTimeUtc.ToString("o"),
                backupSha256 = bh
            });
            count++;
            _logger.Info(
                $"Backup {item.RelativePath}: hash={item.DestSha256} size={item.DestSize}");
        }

        var backupManifest = new
        {
            createdAt = DateTime.UtcNow.ToString("o"),
            skyrimPath = skyrimRoot,
            files = manifestEntries
        };
        File.WriteAllText(
            Path.Combine(backupDir, "backup-manifest.json"),
            JsonSerializer.Serialize(backupManifest, JsonOpts),
            new UTF8Encoding(false));
        return count;
    }

    private static List<string> ValidateTree(
        string root,
        List<ClientManifestEntry> entries,
        bool requiredOnly,
        CancellationToken ct)
    {
        var errors = new List<string>();
        foreach (var e in entries)
        {
            ct.ThrowIfCancellationRequested();
            if (requiredOnly && !e.Required)
                continue;
            if (!IsSafeRelative(e.RelativeDestination))
            {
                errors.Add($"{e.RelativeDestination}: caminho inseguro");
                continue;
            }

            var path = Path.Combine(root, e.RelativeDestination);
            if (!IsUnderRoot(path, root))
            {
                errors.Add($"{e.RelativeDestination}: fora da raiz");
                continue;
            }

            if (!File.Exists(path))
            {
                errors.Add($"{e.RelativeDestination}: ausente");
                continue;
            }

            var size = new FileInfo(path).Length;
            if (size != e.Size)
            {
                errors.Add($"{e.RelativeDestination}: tamanho {size} != {e.Size}");
                continue;
            }

            var hash = ComputeSha256(path);
            if (!string.Equals(hash, e.Sha256, StringComparison.OrdinalIgnoreCase))
                errors.Add($"{e.RelativeDestination}: hash {hash} != {e.Sha256}");
        }

        return errors;
    }

    private void WriteInstallState(
        string skyrim,
        string official,
        int total,
        int repaired,
        int identical,
        int backedUp,
        string? backupDir)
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
            backedUp,
            backupDirectory = backupDir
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
        string? backupDirectory = null,
        IReadOnlyList<string>? errors = null) =>
        new()
        {
            Success = false,
            Message = message,
            OfficialRoot = officialRoot,
            BackupDirectory = backupDirectory,
            Duration = duration,
            Errors = errors ?? (detail is null ? Array.Empty<string>() : new[] { detail })
        };

    private static string NormalizeRel(string rel) =>
        rel.Replace('/', Path.DirectorySeparatorChar).TrimStart('\\', '/');

    private static bool IsSafeRelative(string rel)
    {
        if (string.IsNullOrWhiteSpace(rel)) return false;
        if (Path.IsPathRooted(rel)) return false;
        if (rel.Contains("..", StringComparison.Ordinal)) return false;
        if (rel.Length >= 2 && char.IsLetter(rel[0]) && rel[1] == ':') return false;
        return true;
    }

    private static bool IsUnderRoot(string path, string root)
    {
        var full = Path.GetFullPath(path);
        var rootFull = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar)
                       + Path.DirectorySeparatorChar;
        return full.StartsWith(rootFull, StringComparison.OrdinalIgnoreCase)
               || string.Equals(full.TrimEnd(Path.DirectorySeparatorChar),
                   rootFull.TrimEnd(Path.DirectorySeparatorChar),
                   StringComparison.OrdinalIgnoreCase);
    }

    private static string ComputeSha256(string path)
    {
        using var stream = File.OpenRead(path);
        var hash = SHA256.HashData(stream);
        return Convert.ToHexString(hash);
    }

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
