namespace SkyrimRPLauncher.Models;

public sealed class ProcessStartResult
{
    public bool Success { get; init; }
    public int? ProcessId { get; init; }
    public string? ErrorMessage { get; init; }

    public static ProcessStartResult Ok(int processId) => new()
    {
        Success = true,
        ProcessId = processId
    };

    public static ProcessStartResult Fail(string message) => new()
    {
        Success = false,
        ErrorMessage = message
    };
}
