namespace SkyrimRPLauncher.Models;

public sealed class AuthenticatedAccount
{
    public Guid Id { get; init; }
    public string Username { get; init; } = string.Empty;
    public string Status { get; init; } = "active";
    public DateTimeOffset? CreatedAt { get; init; }
    public IReadOnlyList<string> Roles { get; init; } = Array.Empty<string>();
    public IReadOnlyList<string> Permissions { get; init; } = Array.Empty<string>();

    public bool HasPermission(string code) =>
        Permissions.Any(p => string.Equals(p, code, StringComparison.OrdinalIgnoreCase));

    public bool CanAccessAdmin =>
        HasPermission(PermissionCodes.UsersRead) ||
        HasPermission(PermissionCodes.UsersSearch) ||
        HasPermission(PermissionCodes.CharactersRead) ||
        HasPermission(PermissionCodes.SessionsRead) ||
        HasPermission(PermissionCodes.PunishmentsRead) ||
        HasPermission(PermissionCodes.ReportsRead) ||
        HasPermission(PermissionCodes.AuditRead) ||
        HasPermission(PermissionCodes.RolesRead) ||
        HasPermission(PermissionCodes.ServersRead) ||
        HasPermission(PermissionCodes.InventoryRead) ||
        HasPermission(PermissionCodes.InventoryAdjust) ||
        HasPermission(PermissionCodes.InventoryView) ||
        HasPermission(PermissionCodes.InventoryGrant) ||
        HasPermission(PermissionCodes.InventoryRemove) ||
        HasPermission(PermissionCodes.InventoryReconcile);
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
    public string ServerAddress { get; init; } = ProductionEndpoints.ServerAddress;
    public int ServerPort { get; init; } = ProductionEndpoints.ServerPort;
}
