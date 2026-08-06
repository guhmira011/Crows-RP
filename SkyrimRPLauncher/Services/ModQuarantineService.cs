using System.IO;
using System.Text;
using System.Text.Json;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class ModQuarantineService : IModQuarantineService
{
    private static readonly JsonSerializerOptions JsonOpts = new() { WriteIndented = true };
    private readonly ILoggingService _logger;

    public ModQuarantineService(ILoggingService logger) => _logger = logger;

    public Task<string> QuarantineFileAsync(
        string skyrimPath, string relativePath, string reason, CancellationToken cancellationToken = default)
    {
        return Task.Run(() =>
        {
            ModSyncPaths.EnsureDirectories();
            var rel = ModHashHelper.NormalizeRel(relativePath);
            var source = Path.Combine(skyrimPath, rel.Replace('/', Path.DirectorySeparatorChar));
            if (!File.Exists(source))
                return string.Empty;

            var quarantineDir = ModSyncPaths.NewQuarantineDirectory();
            var dest = Path.Combine(quarantineDir, rel.Replace('/', Path.DirectorySeparatorChar));
            Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
            File.Move(source, dest, overwrite: true);

            var meta = new
            {
                relativePath = rel,
                reason,
                quarantinedAt = DateTimeOffset.UtcNow
            };
            File.WriteAllText(
                Path.Combine(quarantineDir, "quarantine-manifest.json"),
                JsonSerializer.Serialize(meta, JsonOpts),
                Encoding.UTF8);

            _logger.Info($"Quarentena: {rel} — {reason}");
            return quarantineDir;
        }, cancellationToken);
    }

    public Task<int> QuarantineForbiddenAsync(
        string skyrimPath,
        IReadOnlyList<string> forbiddenFiles,
        IReadOnlyList<string> forbiddenPlugins,
        IReadOnlySet<string> managedPlugins,
        CancellationToken cancellationToken = default)
    {
        return Task.Run(() =>
        {
            var count = 0;
            string? lastDir = null;

            void Quarantine(string relative, string reason)
            {
                var rel = ModHashHelper.NormalizeRel(relative);
                var source = Path.Combine(skyrimPath, rel.Replace('/', Path.DirectorySeparatorChar));
                if (!File.Exists(source))
                    return;

                lastDir ??= ModSyncPaths.NewQuarantineDirectory();
                var dest = Path.Combine(lastDir, rel.Replace('/', Path.DirectorySeparatorChar));
                Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
                File.Move(source, dest, overwrite: true);
                count++;
                _logger.Info($"Quarentena forbidden: {rel} — {reason}");
            }

            foreach (var f in forbiddenFiles)
                Quarantine(f, "forbiddenFiles");

            foreach (var p in forbiddenPlugins)
                Quarantine(Path.Combine("Data", p).Replace('\\', '/'), "forbiddenPlugins");

            // Allowlist estrita para plugins: Data/*.esp|esm|esl não gerenciados e não vanilla
            var dataDir = Path.Combine(skyrimPath, "Data");
            if (Directory.Exists(dataDir))
            {
                var vanilla = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
                {
                    "Skyrim.esm", "Update.esm", "Dawnguard.esm", "HearthFires.esm", "Dragonborn.esm"
                };

                foreach (var file in Directory.EnumerateFiles(dataDir, "*.*", SearchOption.TopDirectoryOnly))
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    var name = Path.GetFileName(file);
                    var ext = Path.GetExtension(name);
                    if (ext is not (".esp" or ".esm" or ".esl"))
                        continue;
                    if (vanilla.Contains(name))
                        continue;
                    if (managedPlugins.Contains(name) ||
                        managedPlugins.Contains(ModHashHelper.NormalizeRel("Data/" + name)))
                        continue;

                    Quarantine("Data/" + name, "plugin não autorizado pela modlist");
                }
            }

            if (lastDir is not null)
            {
                File.WriteAllText(
                    Path.Combine(lastDir, "quarantine-manifest.json"),
                    JsonSerializer.Serialize(new { count, at = DateTimeOffset.UtcNow }, JsonOpts),
                    Encoding.UTF8);
            }

            return count;
        }, cancellationToken);
    }
}
