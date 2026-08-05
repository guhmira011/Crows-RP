using System.Net.Http;
using Moq;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services;
using SkyrimRPLauncher.Services.Interfaces;
using Xunit;

namespace SkyrimRPLauncher.Tests;

public class ApplicationUpdateServiceTests
{
    private static (VelopackApplicationUpdateService svc, Mock<IVelopackUpdateClient> client) Create(
        bool installed = true,
        string current = "0.1.0",
        object? updatePayload = null)
    {
        var client = new Mock<IVelopackUpdateClient>();
        client.SetupGet(c => c.IsInstalled).Returns(installed);
        client.SetupGet(c => c.CurrentVersion).Returns(current);
        client.SetupProperty(c => c.Channel, UpdateChannels.Beta);
        client.SetupProperty(c => c.UpdateSource, ProductionEndpoints.UpdateSource);
        client.Setup(c => c.CheckForUpdatesAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(updatePayload);

        var config = new Mock<IConfigurationService>();
        config.SetupGet(c => c.Config).Returns(new AppConfig
        {
            UpdateChannel = UpdateChannels.Beta,
            UpdateSource = ProductionEndpoints.UpdateSource,
            LauncherVersion = current
        });
        config.Setup(c => c.Apply(It.IsAny<Action<AppConfig>>()));
        config.Setup(c => c.SaveAsync()).Returns(Task.CompletedTask);

        var policy = new Mock<ILauncherVersionPolicyService>();
        policy.Setup(p => p.FetchPolicyAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync((LauncherVersionPolicy?)null);

        var logger = new Mock<ILoggingService>();
        var svc = new VelopackApplicationUpdateService(client.Object, config.Object, policy.Object, logger.Object);
        return (svc, client);
    }

    [Fact]
    public async Task No_update_when_not_installed()
    {
        var (svc, _) = Create(installed: false);
        var info = await svc.CheckForUpdatesAsync();
        Assert.Null(info);
        Assert.Equal(ApplicationUpdateState.NotInstalled, svc.State);
    }

    [Fact]
    public async Task No_update_when_feed_empty()
    {
        var (svc, _) = Create(updatePayload: null);
        var info = await svc.CheckForUpdatesAsync();
        Assert.Null(info);
        Assert.Equal(ApplicationUpdateState.UpToDate, svc.State);
    }

    [Fact]
    public async Task Source_unavailable_returns_null()
    {
        var (svc, client) = Create();
        client.Setup(c => c.CheckForUpdatesAsync(It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException("offline"));

        var info = await svc.CheckForUpdatesAsync();
        Assert.Null(info);
        Assert.Equal(ApplicationUpdateState.Failed, svc.State);
    }

    [Fact]
    public async Task Cancel_download_sets_cancelled()
    {
        var (svc, client) = Create();
        client.Setup(c => c.DownloadUpdatesAsync(It.IsAny<object>(), It.IsAny<Action<int>?>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new OperationCanceledException());

        var update = new ApplicationUpdateInfo
        {
            Version = "0.1.1",
            NativePayload = new object()
        };

        var result = await svc.DownloadUpdateAsync(update, null, new CancellationToken(true));
        Assert.False(result.Success);
        Assert.Equal(ApplicationUpdateState.Cancelled, result.State);
    }

    [Fact]
    public void Minimum_policy_blocks_play()
    {
        Assert.True(VersionCompare.IsBelowMinimum("0.1.0", "0.2.0"));
        Assert.False(VersionCompare.IsBelowMinimum("0.2.0", "0.2.0"));
    }

    [Fact]
    public void SetChannel_normalizes()
    {
        var (svc, client) = Create();
        svc.SetChannel("BETA");
        Assert.Equal(UpdateChannels.Beta, client.Object.Channel);
    }
}
