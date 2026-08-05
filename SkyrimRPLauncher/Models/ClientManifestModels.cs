using System.Text.Json.Serialization;

namespace SkyrimRPLauncher.Models;

public sealed class ClientManifestDocument
{
    [JsonPropertyName("version")]
    public string Version { get; set; } = "1";

    [JsonPropertyName("packageId")]
    public string PackageId { get; set; } = "crows-rp-client";

    [JsonPropertyName("files")]
    public List<ClientManifestEntry> Files { get; set; } = new();
}

public sealed class ClientManifestEntry
{
    [JsonPropertyName("relativeDestination")]
    public string RelativeDestination { get; set; } = string.Empty;

    [JsonPropertyName("sha256")]
    public string Sha256 { get; set; } = string.Empty;

    [JsonPropertyName("size")]
    public long Size { get; set; }

    [JsonPropertyName("version")]
    public string? Version { get; set; }

    [JsonPropertyName("required")]
    public bool Required { get; set; } = true;

    [JsonPropertyName("purpose")]
    public string? Purpose { get; set; }

    /// <summary>Ignorado na validação; legado do staging PowerShell.</summary>
    [JsonPropertyName("source")]
    public string? Source { get; set; }
}

public sealed class ClientPrepareResult
{
    public bool Success { get; init; }
    public string Message { get; init; } = string.Empty;
    public string? OfficialRoot { get; init; }
    public string? BackupDirectory { get; init; }
    public int RepairedCount { get; init; }
    public int IdenticalCount { get; init; }
    public int BackedUpCount { get; init; }
    public TimeSpan Duration { get; init; }
    public IReadOnlyList<string> Errors { get; init; } = Array.Empty<string>();
}

public enum ClientFileClass
{
    Missing,
    Identical,
    Conflict,
    OfficialMissing
}
