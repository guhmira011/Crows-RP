namespace SkyrimRPLauncher.Models;

public sealed class ClientInstallProbeResult
{
    public bool OverallSuccess { get; init; }
    public string Summary { get; init; } = string.Empty;
    public string ReportPath { get; init; } = string.Empty;
    public IReadOnlyList<ClientInstallProbeItem> Items { get; init; } = Array.Empty<ClientInstallProbeItem>();
}

public sealed class ClientInstallProbeItem
{
    public string Category { get; init; } = string.Empty;
    public string Name { get; init; } = string.Empty;
    public bool Success { get; init; }
    public string Detail { get; init; } = string.Empty;
}
