using DungeonCatalog;
using Mutagen.Bethesda;
using Mutagen.Bethesda.Plugins;
using Mutagen.Bethesda.Skyrim;
using Noggog;

namespace DungeonCatalog.Tests;

public class ItemCatalogGeneratorTests
{
    private static readonly ModKey MasterKey = ModKey.FromNameAndExtension("ItemMaster.esm");
    private static readonly ModKey LightKey = ModKey.FromNameAndExtension("ItemLight.esl");

    [Fact]
    public void CanonicalId_FromFormKey_MatchesBackendFormat()
    {
        var key = MasterKey.MakeFormKey(0x139B9);
        Assert.Equal("ItemMaster.esm:000139B9", ItemCatalogGenerator.CanonicalIdFromFormKey(key));
    }

    [Fact]
    public void InventoryTypes_ExcludeCell()
    {
        Assert.True(InventoryRecordTypes.IsInventoryType("WEAP"));
        Assert.False(InventoryRecordTypes.IsInventoryType("CELL"));
        Assert.False(InventoryRecordTypes.IsInventoryType("NPC_"));
    }

    [Fact]
    public void Fixture_WeaponDiscovered_CellIgnored_EslSupported()
    {
        var dataDir = CreateFixtureData();
        try
        {
            var root = ItemCatalogGenerator.Generate(
                dataDir,
                new[] { "ItemMaster.esm", "ItemLight.esl" },
                generatedAt: DateTimeOffset.Parse("2026-08-13T00:00:00Z"));

            Assert.Equal(1, root.SchemaVersion);
            Assert.Contains("ItemMaster.esm", root.Plugins);
            Assert.Contains("ItemLight.esl", root.Plugins);
            Assert.False(string.IsNullOrWhiteSpace(root.CatalogSha256));

            Assert.Contains(root.Items, i => i.RecordType == "WEAP" && i.EditorId == "TestIronSword");
            Assert.DoesNotContain(root.Items, i => i.RecordType == "CELL");
            Assert.Contains(root.Items, i => i.Plugin.Equals("ItemLight.esl", StringComparison.OrdinalIgnoreCase));

            var weap = root.Items.Single(i => i.EditorId == "TestIronSword");
            Assert.True(weap.Discovered);
            Assert.StartsWith("ItemMaster.esm:", weap.CanonicalId, StringComparison.Ordinal);
            Assert.Equal(8, weap.LocalFormId.Length);

            // Deterministic for fixed timestamp
            var again = ItemCatalogGenerator.Generate(
                dataDir,
                new[] { "ItemMaster.esm", "ItemLight.esl" },
                generatedAt: DateTimeOffset.Parse("2026-08-13T00:00:00Z"));
            Assert.Equal(root.CatalogSha256, again.CatalogSha256);
        }
        finally
        {
            try { Directory.Delete(dataDir, true); } catch { /* unlock race */ }
        }
    }

    [Fact]
    public void MissingPlugin_FailsClearly()
    {
        var tmp = Path.Combine(Path.GetTempPath(), "item-catalog-missing-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(tmp);
        try
        {
            var ex = Assert.ThrowsAny<Exception>(() =>
                ItemCatalogGenerator.Generate(tmp, new[] { "Missing.esm" }));
            Assert.Contains("Missing.esm", ex.Message, StringComparison.OrdinalIgnoreCase);
        }
        finally
        {
            Directory.Delete(tmp, true);
        }
    }

    private static string CreateFixtureData()
    {
        var dir = Path.Combine(Path.GetTempPath(), "item-catalog-fix-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);

        var master = new SkyrimMod(MasterKey, SkyrimRelease.SkyrimSE);
        var sword = master.Weapons.AddNew("TestIronSword");
        sword.Name = "Test Iron Sword";
        if (sword.BasicStats != null)
        {
            sword.BasicStats.Weight = 9;
            sword.BasicStats.Value = 25;
        }

        var cell = new Cell(master.GetNextFormKey(), SkyrimRelease.SkyrimSE);
        cell.EditorID = "ShouldNotBeCataloged";
        cell.Flags = Cell.Flag.IsInteriorCell;
        master.Cells.AddInteriorCell(cell);

        var masterPath = Path.Combine(dir, "ItemMaster.esm");
        master.WriteToBinary(masterPath);

        var light = new SkyrimMod(LightKey, SkyrimRelease.SkyrimSE);
        var gem = light.MiscItems.AddNew("LightMiscGem");
        gem.Name = "Light Plugin Gem";
        gem.Weight = 0.1f;
        gem.Value = 10;
        var lightPath = Path.Combine(dir, "ItemLight.esl");
        light.WriteToBinary(lightPath);

        return dir;
    }
}
