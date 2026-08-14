using System.Text.Json.Serialization;

namespace DungeonCatalog;

public sealed class ItemCatalogRoot
{
    [JsonPropertyName("schema_version")]
    public int SchemaVersion { get; set; } = 1;

    [JsonPropertyName("generated_at")]
    public string GeneratedAt { get; set; } = "";

    [JsonPropertyName("catalog_sha256")]
    public string CatalogSha256 { get; set; } = "";

    [JsonPropertyName("plugins")]
    public List<string> Plugins { get; set; } = new();

    [JsonPropertyName("stats")]
    public ItemCatalogStats Stats { get; set; } = new();

    [JsonPropertyName("items")]
    public List<DiscoveredItem> Items { get; set; } = new();
}

public sealed class ItemCatalogStats
{
    [JsonPropertyName("plugins_processed")]
    public int PluginsProcessed { get; set; }

    [JsonPropertyName("by_record_type")]
    public Dictionary<string, int> ByRecordType { get; set; } = new(StringComparer.Ordinal);

    [JsonPropertyName("by_plugin")]
    public Dictionary<string, int> ByPlugin { get; set; } = new(StringComparer.OrdinalIgnoreCase);

    [JsonPropertyName("discovered")]
    public int Discovered { get; set; }

    [JsonPropertyName("enabled")]
    public int Enabled { get; set; }

    [JsonPropertyName("disabled_by_policy")]
    public int DisabledByPolicy { get; set; }
}

public sealed class DiscoveredItem
{
    [JsonPropertyName("canonical_id")]
    public string CanonicalId { get; set; } = "";

    [JsonPropertyName("plugin")]
    public string Plugin { get; set; } = "";

    [JsonPropertyName("local_form_id")]
    public string LocalFormId { get; set; } = "";

    [JsonPropertyName("base_id")]
    public int BaseId { get; set; }

    [JsonPropertyName("record_type")]
    public string RecordType { get; set; } = "";

    [JsonPropertyName("editor_id")]
    public string? EditorId { get; set; }

    [JsonPropertyName("name")]
    public string Name { get; set; } = "";

    [JsonPropertyName("weight")]
    public double? Weight { get; set; }

    [JsonPropertyName("value")]
    public int? Value { get; set; }

    [JsonPropertyName("stackable")]
    public bool Stackable { get; set; } = true;

    [JsonPropertyName("playable")]
    public bool Playable { get; set; } = true;

    [JsonPropertyName("quest_item")]
    public bool QuestItem { get; set; }

    [JsonPropertyName("keywords")]
    public List<string>? Keywords { get; set; }

    [JsonPropertyName("discovered")]
    public bool Discovered { get; set; } = true;

    [JsonPropertyName("enabled")]
    public bool Enabled { get; set; } = true;

    [JsonPropertyName("tradeable")]
    public bool Tradeable { get; set; } = true;

    [JsonPropertyName("droppable")]
    public bool Droppable { get; set; } = true;

    [JsonPropertyName("sellable")]
    public bool Sellable { get; set; } = true;

    [JsonPropertyName("buyable")]
    public bool Buyable { get; set; } = true;

    [JsonPropertyName("disabled_reason")]
    public string? DisabledReason { get; set; }
}

/// <summary>Central inventory-capable Bethesda record types.</summary>
public static class InventoryRecordTypes
{
    public static readonly HashSet<string> All = new(StringComparer.Ordinal)
    {
        "WEAP",
        "ARMO",
        "ALCH",
        "INGR",
        "MISC",
        "AMMO",
        "BOOK",
        "KEYM",
        "SCRL",
        "SLGM",
        "LIGH",
    };

    public static bool IsInventoryType(string recordType) => All.Contains(recordType);
}
