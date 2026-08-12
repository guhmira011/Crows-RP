using System.Text.Json.Serialization;

namespace DungeonCatalog;

public sealed class EnemyCatalogRoot
{
    [JsonPropertyName("version")]
    public int Version { get; set; } = 1;

    [JsonPropertyName("generatedAt")]
    public string GeneratedAt { get; set; } = "";

    [JsonPropertyName("loadOrder")]
    public List<string> LoadOrder { get; set; } = new();

    [JsonPropertyName("stats")]
    public EnemyCatalogStats Stats { get; set; } = new();

    [JsonPropertyName("entries")]
    public List<EnemyCatalogEntry> Entries { get; set; } = new();
}

public sealed class EnemyCatalogStats
{
    [JsonPropertyName("analyzed")]
    public int Analyzed { get; set; }

    [JsonPropertyName("safe")]
    public int Safe { get; set; }

    [JsonPropertyName("review")]
    public int Review { get; set; }

    [JsonPropertyName("excluded")]
    public int Excluded { get; set; }

    [JsonPropertyName("byFamily")]
    public Dictionary<string, int> ByFamily { get; set; } = new(StringComparer.Ordinal);
}

public sealed class EnemyCatalogEntry
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = "";

    [JsonPropertyName("baseFormDesc")]
    public string BaseFormDesc { get; set; } = "";

    [JsonPropertyName("sourcePlugin")]
    public string SourcePlugin { get; set; } = "";

    [JsonPropertyName("editorId")]
    public string? EditorId { get; set; }

    [JsonPropertyName("name")]
    public string? Name { get; set; }

    [JsonPropertyName("family")]
    public string Family { get; set; } = "unknown";

    [JsonPropertyName("rank")]
    public int Rank { get; set; } = 1;

    [JsonPropertyName("spawnSafety")]
    public string SpawnSafety { get; set; } = "EXCLUDED";

    [JsonPropertyName("maxPerRun")]
    public int? MaxPerRun { get; set; }

    [JsonPropertyName("bossCandidate")]
    public bool BossCandidate { get; set; }

    [JsonPropertyName("raceEditorId")]
    public string? RaceEditorId { get; set; }

    [JsonPropertyName("notes")]
    public string? Notes { get; set; }
}
