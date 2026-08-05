using System.IO;

namespace SkyrimRPLauncher.Helpers;

public static class AppPaths
{
    private static readonly string Root =
        Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            "SkyrimRP",
            "Launcher");

    public static string ConfigDirectory => Root;

    public static string ConfigFilePath => Path.Combine(Root, "config.json");

    public static string LogsDirectory => Path.Combine(Root, "Logs");

    public static string LogFilePath => Path.Combine(LogsDirectory, "launcher.log");

    public static void EnsureDirectories()
    {
        Directory.CreateDirectory(ConfigDirectory);
        Directory.CreateDirectory(LogsDirectory);
    }
}
