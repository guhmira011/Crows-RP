using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Models.Mods;

namespace SkyrimRPLauncher.Services.Interfaces;

public interface IModlistFeedService
{
    Task<ModlistManifest> FetchModlistAsync(string channel, CancellationToken cancellationToken = default);
}

public interface IModManifestSignatureService
{
    bool VerifyModlist(ModlistManifest manifest, string rawJson, out string? error);
}

public interface IModStateService
{
    Task<InstalledModsDocument> LoadAsync(CancellationToken cancellationToken = default);
    Task SaveAsync(InstalledModsDocument document, CancellationToken cancellationToken = default);
    Task<ModTransactionState?> LoadActiveTransactionAsync(CancellationToken cancellationToken = default);
    Task SaveActiveTransactionAsync(ModTransactionState state, CancellationToken cancellationToken = default);
    Task ClearActiveTransactionAsync(CancellationToken cancellationToken = default);
}

public interface IModSyncPlanner
{
    ModSyncPlan BuildPlan(
        ModlistManifest modlist,
        InstalledModsDocument installed,
        string skyrimPath,
        string launcherVersion);
}

public interface IModDownloadService
{
    Task<ModDownloadResult> DownloadAsync(
        string url,
        string destinationPath,
        string expectedSha256,
        long expectedSize,
        IProgress<ModSyncProgress>? progress = null,
        CancellationToken cancellationToken = default);
}

public sealed class ModDownloadResult
{
    public bool Success { get; init; }
    public string? Path { get; init; }
    public string? Error { get; init; }
    public bool FromCache { get; init; }

    public static ModDownloadResult Ok(string path, bool fromCache = false) =>
        new() { Success = true, Path = path, FromCache = fromCache };

    public static ModDownloadResult Fail(string error) =>
        new() { Success = false, Error = error };
}

public interface IModPackageService
{
    Task<string?> TryGetCachedPackageAsync(string modId, string version, string sha256, CancellationToken cancellationToken = default);
    Task StorePackageInCacheAsync(string sourceZipPath, string modId, string version, string sha256, CancellationToken cancellationToken = default);
    Task<ModExtractResult> ExtractSafeAsync(
        string zipPath,
        string stagingRoot,
        ModFileManifest? expectedManifest,
        CancellationToken cancellationToken = default);
}

public sealed class ModExtractResult
{
    public bool Success { get; init; }
    public string? StagingPath { get; init; }
    public string? Error { get; init; }
    public List<string> ExtractedFiles { get; init; } = new();

    public static ModExtractResult Ok(string staging, List<string> files) =>
        new() { Success = true, StagingPath = staging, ExtractedFiles = files };

    public static ModExtractResult Fail(string error) =>
        new() { Success = false, Error = error };
}

public interface IModValidationService
{
    Task<ModValidationResult> ValidatePackageFileAsync(string zipPath, string expectedSha256, long expectedSize, CancellationToken cancellationToken = default);
    Task<ModValidationResult> ValidateExtractedFilesAsync(string stagingRoot, ModFileManifest manifest, CancellationToken cancellationToken = default);
    Task<ModValidationResult> ValidateInstalledModAsync(string skyrimPath, ModFileManifest manifest, CancellationToken cancellationToken = default);
    ModValidationResult ValidateCompatibility(ModlistManifest modlist, string? skyrimVersion, string? skseVersion, string? skympCommit);
    ModValidationResult ValidateDllMetadata(ModFileEntry entry, string filePath);
}

public sealed class ModValidationResult
{
    public bool Success { get; init; }
    public string Message { get; init; } = string.Empty;
    public List<string> Errors { get; init; } = new();

    public static ModValidationResult Ok(string message = "OK") =>
        new() { Success = true, Message = message };

    public static ModValidationResult Fail(string message, IEnumerable<string>? errors = null) =>
        new()
        {
            Success = false,
            Message = message,
            Errors = errors?.ToList() ?? new List<string> { message }
        };
}

public interface IModQuarantineService
{
    Task<string> QuarantineFileAsync(string skyrimPath, string relativePath, string reason, CancellationToken cancellationToken = default);
    Task<int> QuarantineForbiddenAsync(
        string skyrimPath,
        IReadOnlyList<string> forbiddenFiles,
        IReadOnlyList<string> forbiddenPlugins,
        IReadOnlySet<string> managedPlugins,
        CancellationToken cancellationToken = default);
}

public interface IModInstallationService
{
    Task<ModSyncResult> ApplyPlanAsync(
        ModSyncPlan plan,
        string skyrimPath,
        IProgress<ModSyncProgress>? progress = null,
        CancellationToken cancellationToken = default);

    Task<ModSyncResult> RecoverIncompleteTransactionAsync(
        string skyrimPath,
        CancellationToken cancellationToken = default);
}

public interface IPluginLoadOrderService
{
    Task BackupAsync(CancellationToken cancellationToken = default);
    Task WriteAsync(IReadOnlyList<string> pluginsTxtOrder, CancellationToken cancellationToken = default);
    Task<bool> ValidateAsync(IReadOnlyList<string> pluginsTxtOrder, CancellationToken cancellationToken = default);
    string GetPluginsTxtPath();
    string GetLoadOrderTxtPath();
}

public interface IModSyncService
{
    Task<ModSyncResult> EnsureModsReadyAsync(
        string skyrimPath,
        IProgress<ModSyncProgress>? progress = null,
        CancellationToken cancellationToken = default);

    Task<ModSyncResult> VerifyAsync(
        string skyrimPath,
        IProgress<ModSyncProgress>? progress = null,
        CancellationToken cancellationToken = default);

    Task<ModSyncResult> RepairAsync(
        string skyrimPath,
        IProgress<ModSyncProgress>? progress = null,
        CancellationToken cancellationToken = default);

    string GetLogsDirectory();
}
