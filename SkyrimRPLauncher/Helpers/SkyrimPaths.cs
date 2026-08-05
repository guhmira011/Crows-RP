using System.IO;

namespace SkyrimRPLauncher.Helpers;

public static class SkyrimPaths
{
    public const string GameFolderName = "Skyrim Special Edition";
    public const string ExecutableName = "SkyrimSE.exe";
    public const string RelativeInstallPath = @"steamapps\common\Skyrim Special Edition";

    public static string GetExecutablePath(string installDirectory) =>
        Path.Combine(installDirectory, ExecutableName);

    public static bool IsValidInstallDirectory(string? directory)
    {
        if (string.IsNullOrWhiteSpace(directory))
            return false;

        try
        {
            var exePath = GetExecutablePath(directory);
            return File.Exists(exePath);
        }
        catch
        {
            return false;
        }
    }
}
