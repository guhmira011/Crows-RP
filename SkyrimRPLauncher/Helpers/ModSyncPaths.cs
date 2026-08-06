using System.IO;

namespace SkyrimRPLauncher.Helpers;

/// <summary>Paths do Mod Sync em LocalAppData (separado do ClientProfile).</summary>
public static class ModSyncPaths
{
    private static readonly string Root = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "CrowsRP",
        "Mods");

    public static string ModsRoot => Root;

    public static string ManifestsRoot => Path.Combine(Root, "manifests");

    public static string DownloadsRoot => Path.Combine(Root, "downloads");

    public static string PackagesRoot => Path.Combine(Root, "packages");

    public static string CacheRoot => Path.Combine(Root, "cache");

    public static string StagingRoot => Path.Combine(Root, "staging");

    public static string QuarantineRoot => Path.Combine(Root, "quarantine");

    public static string BackupsRoot => Path.Combine(Root, "backups");

    public static string StateRoot => Path.Combine(Root, "state");

    public static string LogsRoot => Path.Combine(Root, "logs");

    public static string InstalledModsFile => Path.Combine(StateRoot, "installed-mods.json");

    public static string ActiveTransactionFile => Path.Combine(StateRoot, "active-transaction.json");

    public static string CachedModlistFile(string channel) =>
        Path.Combine(ManifestsRoot, $"modlist.{UpdateChannelsNormalize(channel)}.json");

    public static string PackageCachePath(string modId, string version, string sha256)
    {
        var safeId = SanitizeSegment(modId);
        var safeVer = SanitizeSegment(version);
        var hash = (sha256 ?? string.Empty).Trim().ToLowerInvariant();
        return Path.Combine(PackagesRoot, safeId, safeVer, $"{hash}.zip");
    }

    public static string NewStagingDirectory(string transactionId)
    {
        var dir = Path.Combine(StagingRoot, SanitizeSegment(transactionId));
        Directory.CreateDirectory(dir);
        return dir;
    }

    public static string NewBackupDirectory(string transactionId)
    {
        var dir = Path.Combine(BackupsRoot, SanitizeSegment(transactionId));
        Directory.CreateDirectory(dir);
        return dir;
    }

    public static string NewQuarantineDirectory()
    {
        var ts = DateTime.Now.ToString("yyyyMMdd-HHmmss");
        var dir = Path.Combine(QuarantineRoot, $"{ts}-{Guid.NewGuid():N}");
        Directory.CreateDirectory(dir);
        return dir;
    }

    public static void EnsureDirectories()
    {
        Directory.CreateDirectory(Root);
        Directory.CreateDirectory(ManifestsRoot);
        Directory.CreateDirectory(DownloadsRoot);
        Directory.CreateDirectory(PackagesRoot);
        Directory.CreateDirectory(CacheRoot);
        Directory.CreateDirectory(StagingRoot);
        Directory.CreateDirectory(QuarantineRoot);
        Directory.CreateDirectory(BackupsRoot);
        Directory.CreateDirectory(StateRoot);
        Directory.CreateDirectory(LogsRoot);
    }

    private static string SanitizeSegment(string value)
    {
        if (string.IsNullOrWhiteSpace(value))
            return "_";
        var invalid = Path.GetInvalidFileNameChars();
        var chars = value.Trim().Select(c => invalid.Contains(c) ? '_' : c).ToArray();
        return new string(chars);
    }

    private static string UpdateChannelsNormalize(string? channel)
    {
        var c = (channel ?? "stable").Trim().ToLowerInvariant();
        return c is "stable" or "beta" or "development" ? c : "stable";
    }
}
