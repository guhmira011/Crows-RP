namespace SkyrimRPLauncher.Models;

public sealed class AuthenticatedAccount
{
    public Guid Id { get; init; }
    public string Username { get; init; } = string.Empty;
    public string Status { get; init; } = "active";
    public DateTimeOffset? CreatedAt { get; init; }
}

public enum AuthPanelKind
{
    Login,
    Account,
    Characters
}

public sealed class AuthTokens
{
    public string AccessToken { get; init; } = string.Empty;
    public int ExpiresIn { get; init; }
    public string RefreshToken { get; init; } = string.Empty;
}

public sealed class CharacterSummary
{
    public Guid Id { get; init; }
    public int SlotNumber { get; init; }
    public string Name { get; init; } = string.Empty;
    public string Status { get; init; } = string.Empty;
    public DateTimeOffset? LastPlayedAt { get; init; }
}

public sealed class GameConnectionTicket
{
    public string Ticket { get; init; } = string.Empty;
    public DateTimeOffset ExpiresAt { get; init; }
    public string ServerAddress { get; init; } = "127.0.0.1";
    public int ServerPort { get; init; } = 4000;
}
