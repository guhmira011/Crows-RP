using Velopack;
using Velopack.Sources;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class VelopackUpdateClient : IVelopackUpdateClient
{
    private readonly ILoggingService _logger;

    public VelopackUpdateClient(ILoggingService logger)
    {
        _logger = logger;
    }

    public bool IsInstalled
    {
        get
        {
            try
            {
                return CreateManager().IsInstalled;
            }
            catch
            {
                return false;
            }
        }
    }

    public string? CurrentVersion
    {
        get
        {
            try
            {
                var v = CreateManager().CurrentVersion;
                return v?.ToString();
            }
            catch
            {
                return null;
            }
        }
    }

    public string Channel { get; set; } = UpdateChannels.Stable;
    public string UpdateSource { get; set; } = ProductionEndpoints.UpdateSource;

    public async Task<object?> CheckForUpdatesAsync(CancellationToken cancellationToken)
    {
        var mgr = CreateManager();
        cancellationToken.ThrowIfCancellationRequested();
        return await mgr.CheckForUpdatesAsync().ConfigureAwait(false);
    }

    public async Task DownloadUpdatesAsync(object updateInfo, Action<int>? progress, CancellationToken cancellationToken)
    {
        if (updateInfo is not UpdateInfo info)
            throw new ArgumentException("Payload de atualização inválido.", nameof(updateInfo));

        var mgr = CreateManager();
        await mgr.DownloadUpdatesAsync(info, progress, cancellationToken).ConfigureAwait(false);
    }

    public void ApplyUpdatesAndRestart(object updateInfo)
    {
        if (updateInfo is not UpdateInfo info)
            throw new ArgumentException("Payload de atualização inválido.", nameof(updateInfo));

        var mgr = CreateManager();
        _logger.Info("Updater restarted application");
        mgr.ApplyUpdatesAndRestart(info);
    }

    private UpdateManager CreateManager()
    {
        var sourceUrl = string.IsNullOrWhiteSpace(UpdateSource)
            ? ProductionEndpoints.UpdateSource
            : UpdateSource.Trim().TrimEnd('/');

        IUpdateSource source;
        if (sourceUrl.Contains("github.com", StringComparison.OrdinalIgnoreCase))
        {
            source = new GithubSource(sourceUrl, accessToken: null, prerelease: Channel != UpdateChannels.Stable);
        }
        else
        {
            source = new SimpleWebSource(sourceUrl);
        }

        var options = new UpdateOptions
        {
            ExplicitChannel = UpdateChannels.Normalize(Channel)
        };

        return new UpdateManager(source, options);
    }
}
