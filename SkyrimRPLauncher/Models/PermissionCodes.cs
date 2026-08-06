namespace SkyrimRPLauncher.Models;

/// <summary>Espelho de app/domain/permissions.py — só para UI.</summary>
public static class PermissionCodes
{
    public const string UsersSearch = "users.search";
    public const string UsersRead = "users.read";
    public const string CharactersRead = "characters.read";
    public const string CharactersDisable = "characters.disable";
    public const string CharactersRestore = "characters.restore";
    public const string CharactersPositionReset = "characters.position.reset";
    public const string SessionsRead = "sessions.read";
    public const string SessionsRevoke = "sessions.revoke";
    public const string PunishmentsRead = "punishments.read";
    public const string PunishmentsSoftBan = "punishments.soft_ban";
    public const string PunishmentsPermanentBan = "punishments.permanent_ban";
    public const string PunishmentsRevoke = "punishments.revoke";
    public const string ReportsRead = "reports.read";
    public const string ReportsManage = "reports.manage";
    public const string AuditRead = "audit.read";
    public const string RolesRead = "roles.read";
    public const string RolesAssign = "roles.assign";
    public const string ServersRead = "servers.read";
    public const string ServersManage = "servers.manage";
    public const string ServersMaintenance = "servers.maintenance";
    public const string InventoryRead = "inventory.read";
    public const string InventoryAdjust = "inventory.adjust";
    public const string InventoryView = "inventory.view";
    public const string InventoryGrant = "inventory.grant";
    public const string InventoryRemove = "inventory.remove";
    public const string InventoryEdit = "inventory.edit";
    public const string InventoryTransfer = "inventory.transfer";
    public const string InventoryRollback = "inventory.rollback";
    public const string InventoryReconcile = "inventory.reconcile";
    public const string InventoryViewAudit = "inventory.view_audit";
    public const string InventoryCancelPending = "inventory.cancel_pending";
}
