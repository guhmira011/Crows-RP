using System.Text.Json.Serialization;

namespace SkyrimRPLauncher.Models;

/// <summary>Metadados remotos em {ClientPackageFeed}/package.json</summary>
public sealed class RemoteClientPackageInfo
{
    [JsonPropertyName("packageId")]
    public string PackageId { get; set; } = "crows-rp-client";

    [JsonPropertyName("version")]
    public string Version { get; set; } = string.Empty;

    [JsonPropertyName("fileName")]
    public string FileName { get; set; } = string.Empty;

    [JsonPropertyName("sha256")]
    public string Sha256 { get; set; } = string.Empty;

    [JsonPropertyName("size")]
    public long Size { get; set; }

    [JsonPropertyName("skympCommit")]
    public string? SkympCommit { get; set; }
}

/// <summary>Metadados gravados em official/current/package-meta.json</summary>
public sealed class LocalClientPackageMeta
{
    [JsonPropertyName("packageId")]
    public string PackageId { get; set; } = "crows-rp-client";

    [JsonPropertyName("version")]
    public string Version { get; set; } = string.Empty;

    [JsonPropertyName("sha256")]
    public string Sha256 { get; set; } = string.Empty;

    [JsonPropertyName("skympCommit")]
    public string? SkympCommit { get; set; }

    [JsonPropertyName("installedAtUtc")]
    public string? InstalledAtUtc { get; set; }
}

public sealed class OfficialPackageEnsureResult
{
    public bool Success { get; init; }
    public string Message { get; init; } = string.Empty;
    public string? OfficialRoot { get; init; }
    public string? PackageVersion { get; init; }
    public bool Downloaded { get; init; }
    public IReadOnlyList<string> Errors { get; init; } = Array.Empty<string>();
}

public sealed class OfficialPackageValidationResult
{
    public bool Success { get; init; }
    public string Message { get; init; } = string.Empty;
    public IReadOnlyList<string> Errors { get; init; } = Array.Empty<string>();
}
