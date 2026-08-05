namespace SkyrimRPLauncher.Models;

public sealed record SkyMpCandidate
{
    public string ClientPath { get; init; } = string.Empty;
    public string? ExecutablePath { get; init; }
    public string Source { get; init; } = string.Empty;
    public bool IsValid { get; init; }
    public string? ValidationMessage { get; init; }
}
