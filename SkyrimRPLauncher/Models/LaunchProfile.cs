namespace SkyrimRPLauncher.Models;

public sealed class LaunchProfile
{
    public string Name { get; init; } = string.Empty;
    public string ExecutablePath { get; init; } = string.Empty;
    public string Arguments { get; init; } = string.Empty;
    public string WorkingDirectory { get; init; } = string.Empty;
    public bool RequiresSkyrim { get; init; }
    public bool RequiresServer { get; init; }
    public string? SkyrimPath { get; init; }
    public string? ClientPath { get; init; }
    public string? ServerAddress { get; init; }
    public int? ServerPort { get; init; }
}
