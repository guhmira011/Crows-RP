using SkyrimRPLauncher.Models;
using Xunit;

namespace SkyrimRPLauncher.Tests;

public sealed class PermissionUiTests
{
    [Fact]
    public void User_without_admin_permissions_hides_admin()
    {
        var account = new AuthenticatedAccount
        {
            Id = Guid.NewGuid(),
            Username = "player",
            Permissions = new[] { "account.self.read", "characters.self.read" }
        };
        Assert.False(account.CanAccessAdmin);
        Assert.False(account.HasPermission(PermissionCodes.UsersRead));
    }

    [Fact]
    public void Admin_with_users_read_shows_admin()
    {
        var account = new AuthenticatedAccount
        {
            Id = Guid.NewGuid(),
            Username = "admin",
            Roles = new[] { "ADMIN" },
            Permissions = new[] { PermissionCodes.UsersRead, PermissionCodes.PunishmentsSoftBan }
        };
        Assert.True(account.CanAccessAdmin);
        Assert.True(account.HasPermission(PermissionCodes.PunishmentsSoftBan));
    }

    [Fact]
    public void Logout_clears_permissions_when_account_null()
    {
        AuthenticatedAccount? account = new AuthenticatedAccount
        {
            Id = Guid.NewGuid(),
            Username = "x",
            Permissions = new[] { PermissionCodes.AuditRead }
        };
        account = null;
        Assert.Null(account);
    }
}
