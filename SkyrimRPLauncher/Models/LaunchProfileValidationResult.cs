namespace SkyrimRPLauncher.Models;

public sealed class LaunchProfileValidationResult
{
    public bool IsValid { get; init; }
    public string? ErrorMessage { get; init; }

    public static LaunchProfileValidationResult Ok() => new() { IsValid = true };

    public static LaunchProfileValidationResult Fail(string message) => new()
    {
        IsValid = false,
        ErrorMessage = message
    };
}
