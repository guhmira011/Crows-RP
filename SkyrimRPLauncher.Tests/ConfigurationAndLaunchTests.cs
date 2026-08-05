using System.Diagnostics;
using System.IO;
using System.Text.Json;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services;
using SkyrimRPLauncher.Services.Interfaces;
using Xunit;

namespace SkyrimRPLauncher.Tests;

public sealed class NullLogger : ILoggingService
{
    public void Info(string message) { }
    public void Warning(string message) { }
    public void Error(string message, Exception? exception = null) { }
}

public class ConfigurationServiceTests
{
    [Fact]
    public async Task LoadAsync_OldConfig_FillsNewFieldsWithDefaults()
    {
        var dir = CreateTempDir();
        var path = Path.Combine(dir, "config.json");
        await File.WriteAllTextAsync(path, """
            {
              "SkyrimPath": "C:\\Games\\Skyrim Special Edition",
              "ServerAddress": "192.168.0.10",
              "ServerPort": 9000,
              "LauncherVersion": "0.0.1"
            }
            """);

        var service = new ConfigurationService(new NullLogger(), path);
        await service.LoadAsync();

        Assert.Equal(@"C:\Games\Skyrim Special Edition", service.Config.SkyrimPath);
        // Endpoints de produção são forçados (não ficam no config do usuário).
        Assert.Equal(ProductionEndpoints.ServerAddress, service.Config.ServerAddress);
        Assert.Equal(ProductionEndpoints.ServerPort, service.Config.ServerPort);
        Assert.Equal(ProductionEndpoints.UpdateSource, service.Config.UpdateSource);
        Assert.Equal(string.Empty, service.Config.SkyMpClientPath);
        Assert.Equal(string.Empty, service.Config.SkyMpExecutable);
        Assert.Equal(string.Empty, service.Config.SkyMpArguments);
        Assert.Equal(LaunchModes.SkyMp, service.Config.LaunchMode);
    }

    [Fact]
    public async Task SaveAsync_PersistsNewFields()
    {
        var dir = CreateTempDir();
        var path = Path.Combine(dir, "config.json");

        var service = new ConfigurationService(new NullLogger(), path);
        await service.LoadAsync();

        service.Apply(c =>
        {
            c.SkyMpClientPath = @"D:\SkyMP\client";
            c.SkyMpExecutable = @"D:\SkyMP\client\Client.exe";
            c.SkyMpArguments = "--server {serverAddress} --port {serverPort}";
            c.SkyMpWorkingDirectory = @"D:\SkyMP\client";
            c.ServerAddress = "127.0.0.1";
            c.ServerPort = 7777;
            c.LaunchMode = LaunchModes.SkyMp;
            c.LauncherVersion = "0.0.2";
        });

        await service.SaveAsync();

        var json = await File.ReadAllTextAsync(path);
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;

        Assert.Equal(@"D:\SkyMP\client", root.GetProperty("SkyMpClientPath").GetString());
        Assert.Equal(@"D:\SkyMP\client\Client.exe", root.GetProperty("SkyMpExecutable").GetString());
        Assert.Equal("--server {serverAddress} --port {serverPort}", root.GetProperty("SkyMpArguments").GetString());
        Assert.Equal("0.0.2", root.GetProperty("LauncherVersion").GetString());
        Assert.Equal(LaunchModes.SkyMp, root.GetProperty("LaunchMode").GetString());
    }

    private static string CreateTempDir()
    {
        var dir = Path.Combine(Path.GetTempPath(), "SkyrimRPLauncherTests", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        return dir;
    }
}

public class NetworkValidationTests
{
    [Theory]
    [InlineData(1, true)]
    [InlineData(65535, true)]
    [InlineData(7777, true)]
    [InlineData(0, false)]
    [InlineData(-1, false)]
    [InlineData(65536, false)]
    public void IsValidPort_Works(int port, bool expected)
    {
        Assert.Equal(expected, NetworkValidation.IsValidPort(port));
    }
}

public class LaunchArgumentResolverTests
{
    private readonly LaunchArgumentResolver _resolver = new();

    [Fact]
    public void Resolve_ReplacesKnownPlaceholders()
    {
        var result = _resolver.Resolve(
            "--server {serverAddress} --port {serverPort} --game \"{skyrimPath}\" --client {clientPath}",
            "127.0.0.1",
            7777,
            @"C:\Skyrim Special Edition",
            @"D:\SkyMP");

        Assert.True(result.Success);
        Assert.Contains("127.0.0.1", result.ResolvedArguments);
        Assert.Contains("7777", result.ResolvedArguments);
        Assert.Contains(@"C:\Skyrim Special Edition", result.ResolvedArguments);
        Assert.Equal(8, result.ArgumentList.Count);
        Assert.Equal("--server", result.ArgumentList[0]);
        Assert.Equal("127.0.0.1", result.ArgumentList[1]);
        Assert.Equal("--port", result.ArgumentList[2]);
        Assert.Equal("7777", result.ArgumentList[3]);
    }

    [Fact]
    public void Resolve_UnknownPlaceholder_Fails()
    {
        var result = _resolver.Resolve("--token {authToken}", "127.0.0.1", 7777, null, null);

        Assert.False(result.Success);
        Assert.Equal("authToken", result.UnknownPlaceholder);
        Assert.Contains("desconhecido", result.ErrorMessage, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void Resolve_EmptyTemplate_Succeeds()
    {
        var result = _resolver.Resolve("  ", "127.0.0.1", 7777, null, null);
        Assert.True(result.Success);
        Assert.Empty(result.ArgumentList);
    }
}

public class LaunchProfileServiceTests
{
    private readonly LaunchProfileService _service = new();

    [Fact]
    public void ValidateProfile_MissingExecutable_Fails()
    {
        var profile = new LaunchProfile
        {
            Name = "Test",
            ExecutablePath = @"C:\missing\does-not-exist.exe",
            WorkingDirectory = Path.GetTempPath(),
            RequiresSkyrim = false,
            RequiresServer = false
        };

        var result = _service.ValidateProfile(profile);
        Assert.False(result.IsValid);
        Assert.Contains("não encontrado", result.ErrorMessage, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void ValidateProfile_ValidExecutable_Succeeds()
    {
        var exe = Path.Combine(Path.GetTempPath(), $"skyrp-test-{Guid.NewGuid():N}.exe");
        File.WriteAllBytes(exe, new byte[] { 0x4D, 0x5A });

        try
        {
            var profile = new LaunchProfile
            {
                Name = "Test",
                ExecutablePath = exe,
                WorkingDirectory = Path.GetTempPath(),
                RequiresSkyrim = false,
                RequiresServer = false
            };

            var result = _service.ValidateProfile(profile);
            Assert.True(result.IsValid);
        }
        finally
        {
            File.Delete(exe);
        }
    }

    [Fact]
    public void CreateSkyMpProfile_UsesConfiguredFields()
    {
        var config = new AppConfig
        {
            SkyrimPath = @"C:\Skyrim",
            SkyMpClientPath = @"D:\client",
            SkyMpExecutable = @"D:\client\play.exe",
            SkyMpArguments = "--server {serverAddress}",
            SkyMpWorkingDirectory = @"D:\client",
            ServerAddress = "127.0.0.1",
            ServerPort = 7777,
            LaunchMode = LaunchModes.SkyMp
        };

        var profile = _service.CreateSkyMpProfile(config);

        Assert.Equal(LaunchModes.GetDisplayName(LaunchModes.SkyMp), profile.Name);
        Assert.Equal(@"D:\client\play.exe", profile.ExecutablePath);
        Assert.True(profile.RequiresServer);
        Assert.True(profile.RequiresSkyrim);
        Assert.Equal("--server {serverAddress}", profile.Arguments);
    }
}

public class GameLauncherServiceTests
{
    private sealed class FakeProcessRunner : IProcessRunner
    {
        public ProcessStartInfo? LastStartInfo { get; private set; }
        public ProcessStartResult Result { get; set; } = ProcessStartResult.Ok(1234);

        public ProcessStartResult Start(ProcessStartInfo startInfo)
        {
            LastStartInfo = startInfo;
            return Result;
        }
    }

    private sealed class FakeServerStatus : IServerStatusService
    {
        public bool Online { get; set; } = true;

        public Task<ServerStatus> GetServerStatusAsync(string host, int port, CancellationToken cancellationToken = default)
        {
            return Task.FromResult(new ServerStatus
            {
                IsOnline = Online,
                Host = host,
                Port = port,
                Ping = Online ? 12 : null,
                CheckedAt = DateTime.UtcNow,
                ErrorMessage = Online ? null : "Conexão recusada."
            });
        }
    }

    [Fact]
    public async Task LaunchAsync_MissingExecutable_ReturnsError()
    {
        var runner = new FakeProcessRunner();
        var service = new GameLauncherService(
            new LaunchArgumentResolver(),
            runner,
            new FakeServerStatus(),
            new LaunchProfileService(),
            new NullLogger());

        var profile = new LaunchProfile
        {
            Name = "SkyMP Multiplayer",
            ExecutablePath = @"C:\nope\missing.exe",
            WorkingDirectory = Path.GetTempPath(),
            RequiresSkyrim = false,
            RequiresServer = false
        };

        var result = await service.LaunchAsync(profile);
        Assert.False(result.Success);
        Assert.Null(runner.LastStartInfo);
    }

    [Fact]
    public async Task LaunchAsync_ValidProfile_StartsProcessWithArgumentList()
    {
        var exe = Path.Combine(Path.GetTempPath(), $"skyrp-launch-{Guid.NewGuid():N}.exe");
        await File.WriteAllBytesAsync(exe, new byte[] { 0x4D, 0x5A });

        try
        {
            var runner = new FakeProcessRunner();
            var service = new GameLauncherService(
                new LaunchArgumentResolver(),
                runner,
                new FakeServerStatus { Online = true },
                new LaunchProfileService(),
                new NullLogger());

            var profile = new LaunchProfile
            {
                Name = "SkyMP Multiplayer",
                ExecutablePath = exe,
                WorkingDirectory = Path.GetTempPath(),
                Arguments = "--server {serverAddress} --port {serverPort}",
                RequiresSkyrim = false,
                RequiresServer = true,
                ServerAddress = "127.0.0.1",
                ServerPort = 7777
            };

            var result = await service.LaunchAsync(profile);

            Assert.True(result.Success);
            Assert.NotNull(runner.LastStartInfo);
            Assert.False(runner.LastStartInfo!.UseShellExecute);
            Assert.Equal(4, runner.LastStartInfo.ArgumentList.Count);
            Assert.Equal("127.0.0.1", runner.LastStartInfo.ArgumentList[1]);
            Assert.Equal("7777", runner.LastStartInfo.ArgumentList[3]);
        }
        finally
        {
            File.Delete(exe);
        }
    }
}
