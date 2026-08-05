namespace SkyrimRPLauncher.Models;

public sealed class LaunchResult
{
    public bool Success { get; init; }
    public string? ErrorMessage { get; init; }
    public int? ProcessId { get; init; }

    public static LaunchResult Ok(int processId) => new()
    {
        Success = true,
        ProcessId = processId
    };

    public static LaunchResult Fail(string message) => new()
    {
        Success = false,
        ErrorMessage = message
    };
}
