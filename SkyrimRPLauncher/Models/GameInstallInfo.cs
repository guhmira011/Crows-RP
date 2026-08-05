namespace SkyrimRPLauncher.Models;

public sealed class GameInstallInfo
{
    public string InstallPath { get; init; } = string.Empty;
    public string ExecutablePath { get; init; } = string.Empty;
    public bool IsValid { get; init; }
    public string? DetectionSource { get; init; }
}
