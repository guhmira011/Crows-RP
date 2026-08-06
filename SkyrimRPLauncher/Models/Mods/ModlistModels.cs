namespace SkyrimRPLauncher.Models.Mods;

public sealed class ModlistManifest
{
    public int SchemaVersion { get; set; } = 1;
    public string ModlistVersion { get; set; } = string.Empty;
    public string Channel { get; set; } = "stable";
    public string ServerId { get; set; } = "crows-rp";
    public DateTimeOffset? PublishedAt { get; set; }
    public string MinimumLauncherVersion { get; set; } = "0.1.0";
    public string? ModlistSha256 { get; set; }
    public string? Signature { get; set; }
    public List<string> PluginsTxtOrder { get; set; } = new();
    public List<ModDefinition> Mods { get; set; } = new();
    public List<string> ForbiddenFiles { get; set; } = new();
    public List<string> ForbiddenPlugins { get; set; } = new();
    public List<string> SupportedSkyrimVersions { get; set; } = new();
    public List<string> SupportedSkseVersions { get; set; } = new();
    public string? SupportedSkyMpCommit { get; set; }
}

public sealed class ModDefinition
{
    public string Id { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string Version { get; set; } = string.Empty;
    public bool Required { get; set; } = true;
    public ModDistribution Distribution { get; set; } = new();
    public ModPackageInfo Package { get; set; } = new();
    public string ManifestUrl { get; set; } = string.Empty;
    public ModLicense License { get; set; } = new();
    public List<ModDependency> Dependencies { get; set; } = new();
    public List<ModConflictDecl> Conflicts { get; set; } = new();
    public List<string> Overrides { get; set; } = new();
    public int LoadOrder { get; set; }
    public List<string> SupportedSkyrimVersions { get; set; } = new();
    public List<string> SupportedSkseVersions { get; set; } = new();
    public string? SupportedSkyMpCommit { get; set; }
}

public sealed class ModDistribution
{
    public string Type { get; set; } = "crows-cdn";
    public string PackageUrl { get; set; } = string.Empty;
}

public sealed class ModPackageInfo
{
    public long Size { get; set; }
    public string Sha256 { get; set; } = string.Empty;
}

public sealed class ModLicense
{
    public string Type { get; set; } = string.Empty;
    public bool RedistributionAllowed { get; set; }
    public string Source { get; set; } = string.Empty;
    public string? ProofReference { get; set; }
}

public sealed class ModDependency
{
    public string ModId { get; set; } = string.Empty;
    public string VersionRange { get; set; } = "*";
}

public sealed class ModConflictDecl
{
    public string ModId { get; set; } = string.Empty;
    public string Reason { get; set; } = string.Empty;
}

public sealed class ModFileManifest
{
    public int SchemaVersion { get; set; } = 1;
    public string ModId { get; set; } = string.Empty;
    public string Version { get; set; } = string.Empty;
    public List<ModFileEntry> Files { get; set; } = new();
}

public sealed class ModFileEntry
{
    public string RelativePath { get; set; } = string.Empty;
    public long Size { get; set; }
    public string Sha256 { get; set; } = string.Empty;
    public bool Required { get; set; } = true;
    public bool Mutable { get; set; }
    public string? Architecture { get; set; }
    public string? Publisher { get; set; }
}

public sealed class InstalledModsDocument
{
    public string ModlistVersion { get; set; } = string.Empty;
    public string Channel { get; set; } = "stable";
    public DateTimeOffset? InstalledAt { get; set; }
    public List<InstalledModState> Mods { get; set; } = new();
}

public sealed class InstalledModState
{
    public string Id { get; set; } = string.Empty;
    public string Version { get; set; } = string.Empty;
    public string PackageSha256 { get; set; } = string.Empty;
    public List<InstalledModFileState> Files { get; set; } = new();
}

public sealed class InstalledModFileState
{
    public string RelativePath { get; set; } = string.Empty;
    public string Sha256 { get; set; } = string.Empty;
    public long Size { get; set; }
    public bool Mutable { get; set; }
}

public sealed class ModSyncPlan
{
    public ModlistManifest Modlist { get; set; } = new();
    public List<ModSyncPlanItem> Items { get; set; } = new();
    public List<ModSyncOperation> Operations { get; set; } = new();
    public long TotalDownloadBytes { get; set; }
    public List<string> Errors { get; set; } = new();
    public bool IsValid => Errors.Count == 0;
}

public sealed class ModSyncPlanItem
{
    public string ModId { get; set; } = string.Empty;
    public string? Name { get; set; }
    public string? TargetVersion { get; set; }
    public ModSyncStatus Status { get; set; }
    public ModDefinition? Definition { get; set; }
    public string? Reason { get; set; }
}

public sealed class ModSyncOperation
{
    public ModSyncOperationType Type { get; set; }
    public string ModId { get; set; } = string.Empty;
    public string? Detail { get; set; }
}

public sealed class ModSyncProgress
{
    public ModSyncUiState State { get; set; } = ModSyncUiState.Idle;
    public string Message { get; set; } = string.Empty;
    public string? CurrentMod { get; set; }
    public int CompletedMods { get; set; }
    public int TotalMods { get; set; }
    public long BytesDownloaded { get; set; }
    public long TotalDownloadBytes { get; set; }
    public double BytesPerSecond { get; set; }
    public TimeSpan? EstimatedRemaining { get; set; }
    public double Percent { get; set; }
    public string? Error { get; set; }
}

public sealed class ModSyncResult
{
    public bool Success { get; set; }
    public string Message { get; set; } = string.Empty;
    public List<string> Errors { get; set; } = new();
    public ModSyncPlan? Plan { get; set; }
    public string? QuarantineDirectory { get; set; }
    public int InstalledCount { get; set; }
    public int RepairedCount { get; set; }
    public int QuarantinedCount { get; set; }

    public static ModSyncResult Ok(string message, ModSyncPlan? plan = null) => new()
    {
        Success = true,
        Message = message,
        Plan = plan
    };

    public static ModSyncResult Fail(string message, IEnumerable<string>? errors = null, ModSyncPlan? plan = null) => new()
    {
        Success = false,
        Message = message,
        Errors = errors?.ToList() ?? new List<string> { message },
        Plan = plan
    };
}

public sealed class ModConflict
{
    public string RelativePath { get; set; } = string.Empty;
    public string OwnerModId { get; set; } = string.Empty;
    public string ConflictingModId { get; set; } = string.Empty;
    public string Reason { get; set; } = string.Empty;
}

public sealed class ModTransactionState
{
    public string TransactionId { get; set; } = string.Empty;
    public ModTransactionPhase Phase { get; set; } = ModTransactionPhase.Preparing;
    public string Channel { get; set; } = "stable";
    public string ModlistVersion { get; set; } = string.Empty;
    public string SkyrimPath { get; set; } = string.Empty;
    public DateTimeOffset StartedAt { get; set; }
    public DateTimeOffset? UpdatedAt { get; set; }
    public List<string> CompletedModIds { get; set; } = new();
    public string? Error { get; set; }
}
