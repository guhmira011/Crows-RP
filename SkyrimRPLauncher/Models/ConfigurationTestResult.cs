namespace SkyrimRPLauncher.Models;

public sealed class ConfigurationTestResult
{
    public bool OverallSuccess { get; init; }
    public IReadOnlyList<ConfigurationCheckItem> Items { get; init; } = Array.Empty<ConfigurationCheckItem>();
    public string Summary { get; init; } = string.Empty;
}

public sealed class ConfigurationCheckItem
{
    public string Name { get; init; } = string.Empty;
    public bool Success { get; init; }
    public string Detail { get; init; } = string.Empty;
}
