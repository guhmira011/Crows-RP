using SkyrimRPLauncher.Models;

namespace SkyrimRPLauncher.Services.Interfaces;

public interface IApplicationUpdateService
{
    string InstalledVersion { get; }
    string Channel { get; }
    bool IsInstalled { get; }
    ApplicationUpdateState State { get; }
    ApplicationUpdateInfo? PendingUpdate { get; }

    Task<ApplicationUpdateInfo?> CheckForUpdatesAsync(CancellationToken cancellationToken = default);

    Task<ApplicationUpdateResult> DownloadUpdateAsync(
        ApplicationUpdateInfo update,
        IProgress<int>? progress = null,
        CancellationToken cancellationToken = default);

    Task ApplyUpdateAndRestartAsync(ApplicationUpdateInfo update);

    void SetChannel(string channel);
}

/// <summary>
/// Cliente futuro para GET /api/v1/launcher/version-policy (backend).
/// </summary>
public interface ILauncherVersionPolicyService
{
    Task<LauncherVersionPolicy?> FetchPolicyAsync(CancellationToken cancellationToken = default);
}

/// <summary>
/// Abstração do Velopack para testes unitários.
/// </summary>
public interface IVelopackUpdateClient
{
    bool IsInstalled { get; }
    string? CurrentVersion { get; }
    string Channel { get; set; }
    string UpdateSource { get; set; }

    Task<object?> CheckForUpdatesAsync(CancellationToken cancellationToken);
    Task DownloadUpdatesAsync(object updateInfo, Action<int>? progress, CancellationToken cancellationToken);
    void ApplyUpdatesAndRestart(object updateInfo);
}
