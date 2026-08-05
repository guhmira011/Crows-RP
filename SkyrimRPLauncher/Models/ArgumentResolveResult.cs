namespace SkyrimRPLauncher.Models;

public sealed class ArgumentResolveResult
{
    public bool Success { get; init; }
    public string ResolvedArguments { get; init; } = string.Empty;
    public IReadOnlyList<string> ArgumentList { get; init; } = Array.Empty<string>();
    public string? ErrorMessage { get; init; }
    public string? UnknownPlaceholder { get; init; }

    public static ArgumentResolveResult Ok(string resolved, IReadOnlyList<string> list) => new()
    {
        Success = true,
        ResolvedArguments = resolved,
        ArgumentList = list
    };

    public static ArgumentResolveResult Fail(string message, string? unknownPlaceholder = null) => new()
    {
        Success = false,
        ErrorMessage = message,
        UnknownPlaceholder = unknownPlaceholder
    };
}
