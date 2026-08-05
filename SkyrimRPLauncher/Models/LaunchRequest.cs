namespace SkyrimRPLauncher.Models;

/// <summary>
/// Abstrai o alvo de execução para permitir futuramente
/// SkyrimSE, SKSE, SkyMP bootstrap, etc.
/// </summary>
public sealed class LaunchRequest
{
    public string WorkingDirectory { get; init; } = string.Empty;
    public string ExecutablePath { get; init; } = string.Empty;
    public string Arguments { get; init; } = string.Empty;
}
