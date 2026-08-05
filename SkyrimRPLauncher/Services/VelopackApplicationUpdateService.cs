using System.Reflection;
using Velopack;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class VelopackApplicationUpdateService : IApplicationUpdateService
{
    private readonly IVelopackUpdateClient _client;
    private readonly IConfigurationService _configuration;
    private readonly ILauncherVersionPolicyService _policy;
    private readonly ILoggingService _logger;
    private ApplicationUpdateInfo? _pending;

    public VelopackApplicationUpdateService(
        IVelopackUpdateClient client,
        IConfigurationService configuration,
        ILauncherVersionPolicyService policy,
        ILoggingService logger)
    {
        _client = client;
        _configuration = configuration;
        _policy = policy;
        _logger = logger;
        SyncClientFromConfig();
    }

    public string InstalledVersion
    {
        get
        {
            var fromVelopack = _client.CurrentVersion;
            if (!string.IsNullOrWhiteSpace(fromVelopack))
                return fromVelopack!;

            return Assembly.GetExecutingAssembly().GetName().Version?.ToString(3)
                   ?? _configuration.Config.LauncherVersion
                   ?? "0.0.0";
        }
    }

    public string Channel => UpdateChannels.Normalize(_configuration.Config.UpdateChannel);
    public bool IsInstalled => _client.IsInstalled;
    public ApplicationUpdateState State { get; private set; } = ApplicationUpdateState.Idle;
    public ApplicationUpdateInfo? PendingUpdate => _pending;

    public void SetChannel(string channel)
    {
        var normalized = UpdateChannels.Normalize(channel);
        _configuration.Apply(c => c.UpdateChannel = normalized);
        _client.Channel = normalized;
        _logger.Info($"Update channel set to {normalized}");
    }

    public async Task<ApplicationUpdateInfo?> CheckForUpdatesAsync(CancellationToken cancellationToken = default)
    {
        SyncClientFromConfig();
        State = ApplicationUpdateState.Checking;
        _logger.Info("Update check started");

        if (!_client.IsInstalled)
        {
            State = ApplicationUpdateState.NotInstalled;
            _logger.Info("No update available (app not installed via Velopack)");
            return null;
        }

        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(TimeSpan.FromSeconds(20));

            var native = await _client.CheckForUpdatesAsync(timeout.Token).ConfigureAwait(false);
            if (native is not UpdateInfo updateInfo)
            {
                State = ApplicationUpdateState.UpToDate;
                _logger.Info("No update available");
                return null;
            }

            var version = updateInfo.TargetFullRelease.Version.ToString();
            var notes = updateInfo.TargetFullRelease.NotesHTML
                        ?? updateInfo.TargetFullRelease.NotesMarkdown;

            var policy = await SafeFetchPolicyAsync(timeout.Token).ConfigureAwait(false);
            var isMandatory = policy?.Mandatory == true
                              || VersionCompare.IsBelowMinimum(InstalledVersion, policy?.MinimumSupportedVersion);

            _pending = new ApplicationUpdateInfo
            {
                Version = version,
                Channel = Channel,
                IsMandatory = isMandatory,
                MinimumSupportedVersion = policy?.MinimumSupportedVersion,
                ReleaseNotes = string.IsNullOrWhiteSpace(notes) ? null : notes,
                PublishedAt = null,
                NativePayload = updateInfo
            };

            if (!VersionCompare.IsNewer(version, InstalledVersion) && !isMandatory)
            {
                State = ApplicationUpdateState.UpToDate;
                _logger.Info("No update available");
                _pending = null;
                return null;
            }

            State = ApplicationUpdateState.UpdateAvailable;
            _logger.Info($"Update available {_pending.Version} (mandatory={_pending.IsMandatory})");
            return _pending;
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            State = ApplicationUpdateState.Failed;
            _logger.Warning("Update check timed out");
            return null;
        }
        catch (Exception ex) when (ex.GetType().Name.Contains("NotInstalled", StringComparison.Ordinal))
        {
            State = ApplicationUpdateState.NotInstalled;
            _logger.Info("No update available (NotInstalledException)");
            return null;
        }
        catch (Exception ex)
        {
            State = ApplicationUpdateState.Failed;
            _logger.Warning($"Update check failed: {ex.GetType().Name}: {ex.Message}");
            return null;
        }
    }

    public async Task<ApplicationUpdateResult> DownloadUpdateAsync(
        ApplicationUpdateInfo update,
        IProgress<int>? progress = null,
        CancellationToken cancellationToken = default)
    {
        if (update.NativePayload is null)
            return ApplicationUpdateResult.Fail("Pacote de atualização inválido.");

        SyncClientFromConfig();
        State = ApplicationUpdateState.Downloading;
        _logger.Info("Download started");

        try
        {
            await _client.DownloadUpdatesAsync(
                update.NativePayload,
                p =>
                {
                    progress?.Report(p);
                    if (p is 0 or 25 or 50 or 75 or 100)
                        _logger.Info($"Download progress {p}%");
                },
                cancellationToken).ConfigureAwait(false);

            State = ApplicationUpdateState.ReadyToApply;
            _pending = update;
            _logger.Info("Download completed");
            return ApplicationUpdateResult.Ok(ApplicationUpdateState.ReadyToApply);
        }
        catch (OperationCanceledException)
        {
            State = ApplicationUpdateState.Cancelled;
            _logger.Info("Update cancelled");
            return ApplicationUpdateResult.Fail("Download cancelado.", ApplicationUpdateState.Cancelled);
        }
        catch (Exception ex)
        {
            State = ApplicationUpdateState.Failed;
            _logger.Error("Update failed", ex);
            return ApplicationUpdateResult.Fail($"Falha no download: {ex.GetType().Name}");
        }
    }

    public Task ApplyUpdateAndRestartAsync(ApplicationUpdateInfo update)
    {
        if (update.NativePayload is null)
            throw new InvalidOperationException("Pacote de atualização inválido.");

        State = ApplicationUpdateState.Applying;
        _logger.Info("Update apply requested");

        try
        {
            // Config/tokens ficam em AppData — não limpar refresh token.
            _ = _configuration.SaveAsync();
        }
        catch (Exception ex)
        {
            _logger.Warning($"Não foi possível salvar config antes do update: {ex.Message}");
        }

        _client.ApplyUpdatesAndRestart(update.NativePayload);
        return Task.CompletedTask;
    }

    private void SyncClientFromConfig()
    {
        _client.Channel = UpdateChannels.Normalize(_configuration.Config.UpdateChannel);
        _client.UpdateSource = string.IsNullOrWhiteSpace(_configuration.Config.UpdateSource)
            ? ProductionEndpoints.UpdateSource
            : _configuration.Config.UpdateSource.Trim();
    }

    private async Task<LauncherVersionPolicy?> SafeFetchPolicyAsync(CancellationToken ct)
    {
        try
        {
            return await _policy.FetchPolicyAsync(ct).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            _logger.Warning($"Version policy unavailable: {ex.GetType().Name}");
            return null;
        }
    }
}
