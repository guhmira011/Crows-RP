using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services;
using Xunit;

namespace SkyrimRPLauncher.Tests;

public sealed class InventoryUiHelpersTests
{
    [Theory]
    [InlineData("APPLIED", "✓ Aplicado")]
    [InlineData("QUEUED", "⏳ Aguardando login")]
    [InlineData("REQUIRES_RECONCILIATION", "⚠ Requer verificação")]
    [InlineData("CANCELLED", "⊘ Cancelado")]
    public void StatusLabel_maps_known_statuses(string status, string expected)
    {
        Assert.Equal(expected, InventoryUiHelpers.StatusLabel(status));
    }

    [Theory]
    [InlineData("INVENTORY_LOCK_TIMEOUT", "Outra operação está alterando este inventário. Tente novamente.")]
    [InlineData("INSUFFICIENT_QUANTITY", "O personagem não possui a quantidade necessária.")]
    [InlineData("NEVER_SYNCED", "Este personagem ainda não possui inventário sincronizado.")]
    [InlineData("COMMAND_ALREADY_PROCESSING", "O comando já está sendo processado e não pode ser cancelado.")]
    public void MapError_maps_backend_codes(string code, string expected)
    {
        Assert.Equal(expected, InventoryUiHelpers.MapError(code));
    }

    [Fact]
    public void IdempotencyKey_is_stable_format_and_unique()
    {
        var admin = Guid.Parse("11111111-1111-1111-1111-111111111111");
        var character = Guid.Parse("22222222-2222-2222-2222-222222222222");
        var a = InventoryUiHelpers.NewIdempotencyKey(admin, character, "grant");
        var b = InventoryUiHelpers.NewIdempotencyKey(admin, character, "grant");
        Assert.StartsWith("launcher:", a);
        Assert.Contains(admin.ToString("N"), a);
        Assert.Contains(character.ToString("N"), a);
        Assert.Contains(":grant:", a);
        Assert.NotEqual(a, b);
    }

    [Fact]
    public void Inventory_view_permission_opens_admin()
    {
        var account = new AuthenticatedAccount
        {
            Id = Guid.NewGuid(),
            Username = "inv",
            Permissions = new[] { PermissionCodes.InventoryView }
        };
        Assert.True(account.CanAccessAdmin);
        Assert.True(account.HasPermission(PermissionCodes.InventoryView));
    }

    [Fact]
    public void Inventory_grant_permission_opens_admin()
    {
        var account = new AuthenticatedAccount
        {
            Id = Guid.NewGuid(),
            Username = "grant",
            Permissions = new[] { PermissionCodes.InventoryGrant }
        };
        Assert.True(account.CanAccessAdmin);
    }

    [Fact]
    public void SourceLabel_distinguishes_live_snapshot_never()
    {
        Assert.Equal("Live", new CharacterInventoryView { SourceApi = "LIVE" }.SourceLabel);
        Assert.Equal("Snapshot", new CharacterInventoryView { SourceApi = "SNAPSHOT" }.SourceLabel);
        Assert.Equal("Nunca sincronizado", new CharacterInventoryView { SourceApi = "NEVER_SYNCED" }.SourceLabel);
    }
}
