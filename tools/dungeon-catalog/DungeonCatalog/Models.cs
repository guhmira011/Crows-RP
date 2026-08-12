using System.Text.Json.Serialization;

namespace DungeonCatalog;

public sealed class CatalogRoot
{
    [JsonPropertyName("version")]
    public int Version { get; set; } = 1;

    [JsonPropertyName("generatedAt")]
    public string GeneratedAt { get; set; } = "";

    [JsonPropertyName("loadOrder")]
    public List<string> LoadOrder { get; set; } = new();

    [JsonPropertyName("plugins")]
    public List<PluginMeta> Plugins { get; set; } = new();

    [JsonPropertyName("cells")]
    public List<CatalogCell> Cells { get; set; } = new();
}

public sealed class PluginMeta
{
    [JsonPropertyName("name")]
    public string Name { get; set; } = "";

    [JsonPropertyName("size")]
    public long Size { get; set; }

    [JsonPropertyName("lastWriteTimeUtc")]
    public string LastWriteTimeUtc { get; set; } = "";
}

public sealed class CatalogCell
{
    [JsonPropertyName("cellFormDesc")]
    public string CellFormDesc { get; set; } = "";

    [JsonPropertyName("editorId")]
    public string? EditorId { get; set; }

    [JsonPropertyName("name")]
    public string? Name { get; set; }

    [JsonPropertyName("interior")]
    public bool Interior { get; set; } = true;

    [JsonPropertyName("anchors")]
    public List<CatalogAnchor> Anchors { get; set; } = new();
}

public sealed class CatalogAnchor
{
    [JsonPropertyName("referenceFormDesc")]
    public string ReferenceFormDesc { get; set; } = "";

    [JsonPropertyName("baseFormDesc")]
    public string BaseFormDesc { get; set; } = "";

    [JsonPropertyName("position")]
    public Vec3 Position { get; set; } = new();

    [JsonPropertyName("rotation")]
    public Vec3 Rotation { get; set; } = new();

    [JsonPropertyName("initiallyDisabled")]
    public bool? InitiallyDisabled { get; set; }

    [JsonPropertyName("startsDead")]
    public bool? StartsDead { get; set; }

    [JsonPropertyName("persistent")]
    public bool? Persistent { get; set; }

    [JsonPropertyName("npcEditorId")]
    public string? NpcEditorId { get; set; }

    [JsonPropertyName("npcName")]
    public string? NpcName { get; set; }

    [JsonPropertyName("raceFormDesc")]
    public string? RaceFormDesc { get; set; }
}

public sealed class Vec3
{
    [JsonPropertyName("x")]
    public float X { get; set; }

    [JsonPropertyName("y")]
    public float Y { get; set; }

    [JsonPropertyName("z")]
    public float Z { get; set; }
}

public sealed class CatalogSummaryRoot
{
    [JsonPropertyName("version")]
    public int Version { get; set; } = 1;

    [JsonPropertyName("generatedAt")]
    public string GeneratedAt { get; set; } = "";

    [JsonPropertyName("cellCount")]
    public int CellCount { get; set; }

    [JsonPropertyName("anchorCount")]
    public int AnchorCount { get; set; }

    [JsonPropertyName("cells")]
    public List<CatalogSummaryCell> Cells { get; set; } = new();
}

public sealed class CatalogSummaryCell
{
    [JsonPropertyName("editorId")]
    public string? EditorId { get; set; }

    [JsonPropertyName("name")]
    public string? Name { get; set; }

    [JsonPropertyName("cellFormDesc")]
    public string CellFormDesc { get; set; } = "";

    [JsonPropertyName("anchorCount")]
    public int AnchorCount { get; set; }
}

public sealed class CatalogConfig
{
    public string? DataPath { get; set; }
    public List<string> LoadOrder { get; set; } = new();
    public string? Output { get; set; }
    public string? SummaryOutput { get; set; }
}
