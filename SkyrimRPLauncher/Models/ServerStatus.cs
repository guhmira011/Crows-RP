namespace SkyrimRPLauncher.Models;

public sealed class ServerStatus
{
    public bool IsOnline { get; init; }
    public string Host { get; init; } = string.Empty;
    public int Port { get; init; }
    public int? Ping { get; init; }
    public DateTime CheckedAt { get; init; }
    public string? ErrorMessage { get; init; }

    /// <summary>Jogadores online (API / heartbeat SkyMP).</summary>
    public int? PlayerCount { get; init; }

    public int? MaxPlayers { get; init; }
}
