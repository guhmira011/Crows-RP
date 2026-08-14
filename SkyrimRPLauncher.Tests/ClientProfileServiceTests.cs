using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services;
using SkyrimRPLauncher.Services.Interfaces;
using Xunit;

namespace SkyrimRPLauncher.Tests;

public sealed class ClientProfileServiceTests
{
    [Fact]
    public async Task EnsureReady_repairs_conflict_with_quarantine_and_passes_final_validation()
    {
        var root = Path.Combine(Path.GetTempPath(), "crows-client-profile-" + Guid.NewGuid().ToString("N"));
        var official = Path.Combine(root, "official");
        var skyrim = Path.Combine(root, "skyrim");
        Directory.CreateDirectory(Path.Combine(official, "Data", "Platform", "Plugins"));
        Directory.CreateDirectory(Path.Combine(skyrim, "Data", "Platform", "Plugins"));

        var rel = Path.Combine("Data", "Platform", "Plugins", "skymp5-client.js");
        var officialFile = Path.Combine(official, rel);
        var destFile = Path.Combine(skyrim, rel);
        var officialBytes = Encoding.UTF8.GetBytes("official-client-v2");
        var staleBytes = Encoding.UTF8.GetBytes("stale-client-v1");
        await File.WriteAllBytesAsync(officialFile, officialBytes);
        await File.WriteAllBytesAsync(destFile, staleBytes);

        var sha = Convert.ToHexString(SHA256.HashData(officialBytes));
        var manifest = new
        {
            version = "1",
            packageId = "crows-rp-client",
            files = new[]
            {
                new
                {
                    relativeDestination = "Data/Platform/Plugins/skymp5-client.js",
                    sha256 = sha,
                    size = officialBytes.LongLength,
                    version = "2",
                    required = true,
                    purpose = "core"
                }
            }
        };
        await File.WriteAllTextAsync(
            Path.Combine(official, "manifest.json"),
            JsonSerializer.Serialize(manifest));

        var config = new FakeConfig(new AppConfig
        {
            SkyrimPath = skyrim,
            SkyMpClientPath = official,
            DeveloperMode = true
        });
        var logger = new FakeLogger();
        var svc = new ClientProfileService(config, logger);

        var result = await svc.EnsureReadyAsync(skyrim);

        Assert.True(result.Success, result.Message + " | " + string.Join("; ", result.Errors));
        Assert.Equal(1, result.RepairedCount);
        Assert.True(result.QuarantinedCount >= 1);
        Assert.Equal("official-client-v2", await File.ReadAllTextAsync(destFile));
        Assert.NotNull(result.QuarantineDirectory);
        Assert.True(Directory.Exists(result.QuarantineDirectory));
        Assert.True(File.Exists(Path.Combine(result.QuarantineDirectory!, rel)));
        Assert.True(File.Exists(Path.Combine(result.QuarantineDirectory!, "quarantine-manifest.json")));

        var again = await svc.EnsureReadyAsync(skyrim);
        Assert.True(again.Success);
        Assert.Equal(0, again.RepairedCount);
        Assert.Equal(1, again.IdenticalCount);

        try { Directory.Delete(root, recursive: true); } catch { /* ignore */ }
    }

    [Fact]
    public async Task EnsureReady_purges_orphan_crows_ui_from_PluginsDev()
    {
        var root = Path.Combine(Path.GetTempPath(), "crows-client-profile-" + Guid.NewGuid().ToString("N"));
        var official = Path.Combine(root, "official");
        var skyrim = Path.Combine(root, "skyrim");
        Directory.CreateDirectory(Path.Combine(official, "Data", "Platform", "Plugins"));
        Directory.CreateDirectory(Path.Combine(skyrim, "Data", "Platform", "Plugins"));
        Directory.CreateDirectory(Path.Combine(skyrim, "Data", "Platform", "PluginsDev"));

        var rel = Path.Combine("Data", "Platform", "Plugins", "skymp5-client.js");
        var officialBytes = Encoding.UTF8.GetBytes("official-client-v2");
        await File.WriteAllBytesAsync(Path.Combine(official, rel), officialBytes);
        await File.WriteAllBytesAsync(Path.Combine(skyrim, rel), officialBytes);
        var orphan = Path.Combine(skyrim, "Data", "Platform", "PluginsDev", "crows-ui-client.js");
        await File.WriteAllTextAsync(orphan, "OLD_PLUGIN");

        var sha = Convert.ToHexString(SHA256.HashData(officialBytes));
        var manifest = new
        {
            version = "1",
            packageId = "crows-rp-client",
            files = new[]
            {
                new
                {
                    relativeDestination = "Data/Platform/Plugins/skymp5-client.js",
                    sha256 = sha,
                    size = officialBytes.LongLength,
                    version = "2",
                    required = true,
                    purpose = "core"
                }
            }
        };
        await File.WriteAllTextAsync(
            Path.Combine(official, "manifest.json"),
            JsonSerializer.Serialize(manifest));

        var svc = new ClientProfileService(new FakeConfig(new AppConfig
        {
            SkyrimPath = skyrim,
            SkyMpClientPath = official,
            DeveloperMode = true
        }), new FakeLogger());

        var result = await svc.EnsureReadyAsync(skyrim);

        Assert.True(result.Success, result.Message);
        Assert.False(File.Exists(orphan));
        Assert.True(Directory.Exists(Path.Combine(skyrim, "Data", "Platform", "PluginsDev")));

        try { Directory.Delete(root, recursive: true); } catch { /* ignore */ }
    }

    [Fact]
    public async Task EnsureReady_blocks_when_skyrim_path_invalid()
    {
        var config = new FakeConfig(new AppConfig
        {
            SkyrimPath = @"C:\crows-rp-no-such-skyrim",
            SkyMpClientPath = @"C:\crows-rp-no-such-official",
            DeveloperMode = true
        });
        var svc = new ClientProfileService(config, new FakeLogger());
        var result = await svc.EnsureReadyAsync(@"C:\crows-rp-no-such-skyrim");
        Assert.False(result.Success);
        Assert.Contains("Skyrim", result.Message, StringComparison.OrdinalIgnoreCase);
    }

    private sealed class FakeConfig : IConfigurationService
    {
        public FakeConfig(AppConfig config) => Config = config;
        public AppConfig Config { get; }
        public Task LoadAsync() => Task.CompletedTask;
        public Task SaveAsync() => Task.CompletedTask;
        public void UpdateSkyrimPath(string path) => Config.SkyrimPath = path;
        public void Apply(Action<AppConfig> update) => update(Config);
    }

    private sealed class FakeLogger : ILoggingService
    {
        public void Info(string message) { }
        public void Warning(string message) { }
        public void Error(string message, Exception? exception = null) { }
    }
}
