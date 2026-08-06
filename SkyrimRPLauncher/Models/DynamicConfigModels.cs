namespace SkyrimRPLauncher.Models;

public sealed class DynamicConfigWriteResult
{
    public bool Success { get; init; }
    public string Message { get; init; } = string.Empty;
    public string? FinalPath { get; init; }
    public string? QuarantinePath { get; init; }
    public string? AppliedServerAddress { get; init; }
    public int? AppliedServerPort { get; init; }
    public IReadOnlyList<string> Errors { get; init; } = Array.Empty<string>();
}

public sealed class DynamicConfigValidationResult
{
    public bool Success { get; init; }
    public string Message { get; init; } = string.Empty;
    public IReadOnlyList<string> Errors { get; init; } = Array.Empty<string>();
}
