using System.IO;

namespace SkyrimRPLauncher.Helpers;

/// <summary>Paths do perfil de cliente Crows RP em LocalAppData.</summary>
public static class ClientProfilePaths
{
    private static readonly string Root = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "CrowsRP",
        "ClientProfile");

    public static string ProfileRoot => Root;

    public static string OfficialRoot => Path.Combine(Root, "official");

    public static string OfficialCurrent => Path.Combine(OfficialRoot, "current");

    public static string OfficialPrevious => Path.Combine(OfficialRoot, "previous");

    public static string DownloadsRoot => Path.Combine(Root, "downloads");

    public static string BackupRoot => Path.Combine(Root, "backup");

    public static string QuarantineRoot => Path.Combine(Root, "quarantine");

    public static string InstallStateFile => Path.Combine(Root, "install-state.json");

    public static string NewBackupDirectory()
    {
        var ts = DateTime.Now.ToString("yyyyMMdd-HHmmss");
        var dir = Path.Combine(BackupRoot, ts);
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
        Directory.CreateDirectory(OfficialRoot);
        Directory.CreateDirectory(OfficialCurrent);
        Directory.CreateDirectory(DownloadsRoot);
        Directory.CreateDirectory(BackupRoot);
        Directory.CreateDirectory(QuarantineRoot);
    }
}
