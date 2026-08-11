using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services;
using SkyrimRPLauncher.Services.Interfaces;
using Xunit;

namespace SkyrimRPLauncher.Tests;

public sealed class DynamicClientConfigurationServiceTests
{
    private static GameConnectionTicket Ticket(string address = "", int port = 0) =>
        new()
        {
            Ticket = "test-ticket-value-not-logged",
            ExpiresAt = DateTimeOffset.UtcNow.AddMinutes(1),
            ServerAddress = string.IsNullOrEmpty(address) ? ProductionEndpoints.ServerAddress : address,
            ServerPort = port > 0 ? port : ProductionEndpoints.ServerPort
        };

    private static (string root, string skyrim, DynamicClientConfigurationService svc) CreateFixture()
    {
        var root = Path.Combine(Path.GetTempPath(), "crows-dyn-settings-" + Guid.NewGuid().ToString("N"));
        var skyrim = Path.Combine(root, "skyrim");
        Directory.CreateDirectory(Path.Combine(skyrim, "Data", "Platform", "Plugins"));
        var svc = new DynamicClientConfigurationService(new FakeLogger());
        return (root, skyrim, svc);
    }

    private static string SettingsPath(string skyrim) =>
        Path.Combine(skyrim, "Data", "Platform", "Plugins", "skymp5-client-settings.txt");

    private static string OtherRpSettings180()
    {
        // ~180 bytes, outro servidor + profileId/session residuais
        var json =
            """
            {
              "gameData": { "profileId": 99, "session": "old-session-from-other-rp" },
              "master": "https://gateway.other-rp.example",
              "server-ip": "203.0.113.50",
              "server-master-key": "other-rp-key",
              "server-info-ignore": false,
              "server-port": 7777,
              "endpoint": "https://evil.example"
            }
            """;
        return json.Replace("\r\n", "\n");
    }

    [Fact]
    public async Task Write_when_file_missing_creates_valid_settings()
    {
        var (root, skyrim, svc) = CreateFixture();
        try
        {
            var ticket = Ticket();
            var result = await svc.WriteSkyMpClientSettingsAsync(skyrim, ticket);
            Assert.True(result.Success, result.Message + " | " + string.Join("; ", result.Errors));
            Assert.Null(result.QuarantinePath);

            var path = SettingsPath(skyrim);
            Assert.True(File.Exists(path));
            var validation = await svc.ValidateSkyMpClientSettingsAsync(path, ticket);
            Assert.True(validation.Success, string.Join("; ", validation.Errors));
            Assert.DoesNotContain("profileId", await File.ReadAllTextAsync(path), StringComparison.OrdinalIgnoreCase);
        }
        finally
        {
            TryDelete(root);
        }
    }

    [Fact]
    public async Task Write_quarantines_180_byte_other_rp_file_without_fixed_size_check()
    {
        var (root, skyrim, svc) = CreateFixture();
        try
        {
            var path = SettingsPath(skyrim);
            var old = OtherRpSettings180();
            await File.WriteAllTextAsync(path, old, new UTF8Encoding(false));
            Assert.True(new FileInfo(path).Length >= 150);

            var ticket = Ticket();
            var result = await svc.WriteSkyMpClientSettingsAsync(skyrim, ticket);
            Assert.True(result.Success, string.Join("; ", result.Errors));
            Assert.NotNull(result.QuarantinePath);
            Assert.True(File.Exists(result.QuarantinePath));
            Assert.Contains("quarantine", result.QuarantinePath!, StringComparison.OrdinalIgnoreCase);

            // quarantine/<ts>/Data/Platform/Plugins/file → manifest in quarantine/<ts>/
            var tsDir = result.QuarantinePath!;
            while (!string.IsNullOrEmpty(tsDir) &&
                   !File.Exists(Path.Combine(tsDir, "quarantine-manifest.json")))
            {
                tsDir = Path.GetDirectoryName(tsDir)!;
            }

            Assert.True(File.Exists(Path.Combine(tsDir, "quarantine-manifest.json")));
            var qJson = await File.ReadAllTextAsync(Path.Combine(tsDir, "quarantine-manifest.json"));
            Assert.Contains("DYNAMIC_CONFIG_REPLACED", qJson, StringComparison.Ordinal);

            var neu = await File.ReadAllTextAsync(path);
            Assert.DoesNotContain("203.0.113.50", neu, StringComparison.Ordinal);
            Assert.DoesNotContain("old-session", neu, StringComparison.Ordinal);
            Assert.DoesNotContain("profileId", neu, StringComparison.OrdinalIgnoreCase);
            Assert.Contains(ProductionEndpoints.ServerAddress, neu, StringComparison.Ordinal);
            // Sem erro de "180 != 156"
            Assert.DoesNotContain("156", result.Message, StringComparison.Ordinal);
        }
        finally
        {
            TryDelete(root);
        }
    }

    [Fact]
    public async Task Write_removes_old_profileId_and_session()
    {
        var (root, skyrim, svc) = CreateFixture();
        try
        {
            await File.WriteAllTextAsync(SettingsPath(skyrim), OtherRpSettings180(), new UTF8Encoding(false));
            var ticket = Ticket("10.0.0.5", 4000);
            var result = await svc.WriteSkyMpClientSettingsAsync(skyrim, ticket);
            Assert.True(result.Success, string.Join("; ", result.Errors));

            using var doc = JsonDocument.Parse(await File.ReadAllTextAsync(SettingsPath(skyrim)));
            Assert.Equal(JsonValueKind.Object, doc.RootElement.GetProperty("gameData").ValueKind);
            Assert.False(doc.RootElement.GetProperty("gameData").EnumerateObject().Any());
            Assert.False(doc.RootElement.TryGetProperty("session", out _));
            Assert.False(doc.RootElement.TryGetProperty("profileId", out _));
        }
        finally
        {
            TryDelete(root);
        }
    }

    [Fact]
    public async Task Write_always_uses_production_endpoint_ignoring_ticket_address()
    {
        var (root, skyrim, svc) = CreateFixture();
        try
        {
            var ipv4 = await svc.WriteSkyMpClientSettingsAsync(skyrim, Ticket("192.0.2.10", 4000));
            Assert.True(ipv4.Success);
            Assert.Equal(ProductionEndpoints.ServerAddress, ipv4.AppliedServerAddress);
            Assert.Equal(ProductionEndpoints.ServerPort, ipv4.AppliedServerPort);
            Assert.Contains(ProductionEndpoints.ServerAddress, await File.ReadAllTextAsync(SettingsPath(skyrim)));
            Assert.DoesNotContain("192.0.2.10", await File.ReadAllTextAsync(SettingsPath(skyrim)));

            var host = await svc.WriteSkyMpClientSettingsAsync(skyrim, Ticket("game.crows-rp.example", 4010));
            Assert.True(host.Success, string.Join("; ", host.Errors));
            var text = await File.ReadAllTextAsync(SettingsPath(skyrim));
            Assert.Contains(ProductionEndpoints.ServerAddress, text);
            Assert.Contains(ProductionEndpoints.ServerPort.ToString(), text);
            Assert.DoesNotContain("game.crows-rp.example", text);
            Assert.DoesNotContain("4010", text);
        }
        finally
        {
            TryDelete(root);
        }
    }

    [Fact]
    public async Task Write_rejects_empty_ticket()
    {
        var (root, skyrim, svc) = CreateFixture();
        try
        {
            var result = await svc.WriteSkyMpClientSettingsAsync(skyrim, new GameConnectionTicket
            {
                Ticket = "",
                ExpiresAt = DateTimeOffset.UtcNow.AddMinutes(1),
                ServerAddress = "9.9.9.9",
                ServerPort = 0
            });
            Assert.False(result.Success);
            Assert.Contains(result.Errors, e => e.Contains("ticket", StringComparison.OrdinalIgnoreCase));
        }
        finally
        {
            TryDelete(root);
        }
    }

    [Fact]
    public async Task Write_is_atomic_no_tmp_left_on_success()
    {
        var (root, skyrim, svc) = CreateFixture();
        try
        {
            var result = await svc.WriteSkyMpClientSettingsAsync(skyrim, Ticket());
            Assert.True(result.Success);
            Assert.False(File.Exists(SettingsPath(skyrim) + ".tmp"));
            Assert.True(File.Exists(SettingsPath(skyrim)));
        }
        finally
        {
            TryDelete(root);
        }
    }

    [Fact]
    public async Task Write_recovers_after_quarantine_before_create()
    {
        var (root, skyrim, svc) = CreateFixture();
        try
        {
            var path = SettingsPath(skyrim);
            await File.WriteAllTextAsync(path, OtherRpSettings180(), new UTF8Encoding(false));

            // Simula crash: quarentena manual + pending, sem arquivo final
            ClientProfilePaths.EnsureDirectories();
            var qDir = ClientProfilePaths.NewQuarantineDirectory();
            var qTarget = Path.Combine(qDir, "Data", "Platform", "Plugins", "skymp5-client-settings.txt");
            Directory.CreateDirectory(Path.GetDirectoryName(qTarget)!);
            File.Move(path, qTarget);
            await File.WriteAllTextAsync(
                Path.Combine(ClientProfilePaths.ProfileRoot, "dynamic-settings-pending.json"),
                """{"status":"pending","reason":"DYNAMIC_CONFIG_REPLACED"}""");

            Assert.False(File.Exists(path));

            var ticket = Ticket();
            var result = await svc.WriteSkyMpClientSettingsAsync(skyrim, ticket);
            Assert.True(result.Success, string.Join("; ", result.Errors));
            Assert.True(File.Exists(path));
            // Não restaura o arquivo do outro RP
            var text = await File.ReadAllTextAsync(path);
            Assert.DoesNotContain("203.0.113.50", text);
            Assert.True(File.Exists(qTarget));
        }
        finally
        {
            TryDelete(root);
        }
    }

    [Fact]
    public async Task Validate_rejects_invalid_json_and_wrong_endpoint()
    {
        var (root, skyrim, svc) = CreateFixture();
        try
        {
            var path = SettingsPath(skyrim);
            await File.WriteAllTextAsync(path, "not-json", new UTF8Encoding(false));
            var bad = await svc.ValidateSkyMpClientSettingsAsync(path, Ticket());
            Assert.False(bad.Success);

            await File.WriteAllBytesAsync(path, DynamicClientConfigurationService.BuildSettingsBytes("1.2.3.4", 4000));
            var wrong = await svc.ValidateSkyMpClientSettingsAsync(path, Ticket("9.9.9.9", 4000));
            Assert.False(wrong.Success);
            Assert.Contains(wrong.Errors, e => e.Contains("server-ip", StringComparison.OrdinalIgnoreCase));
        }
        finally
        {
            TryDelete(root);
        }
    }

    [Fact]
    public async Task Validate_accepts_production_endpoint_regardless_of_ticket_host()
    {
        var (root, skyrim, svc) = CreateFixture();
        try
        {
            Assert.True((await svc.WriteSkyMpClientSettingsAsync(skyrim, Ticket("10.0.0.1", 4000))).Success);
            var size = new FileInfo(SettingsPath(skyrim)).Length;
            Assert.True(size > 0);
            // Ticket com host diferente ainda valida: arquivo sempre aponta para produção.
            Assert.True((await svc.ValidateSkyMpClientSettingsAsync(
                SettingsPath(skyrim), Ticket("very-long-hostname.crows-rp.example", 9999))).Success);
            Assert.Contains(ProductionEndpoints.ServerAddress, await File.ReadAllTextAsync(SettingsPath(skyrim)));
        }
        finally
        {
            TryDelete(root);
        }
    }

    [Fact]
    public async Task Write_final_has_correct_endpoint_no_prior_server_data()
    {
        var (root, skyrim, svc) = CreateFixture();
        try
        {
            await File.WriteAllTextAsync(SettingsPath(skyrim), OtherRpSettings180(), new UTF8Encoding(false));
            var ticket = Ticket(ProductionEndpoints.ServerAddress, ProductionEndpoints.ServerPort);
            Assert.True((await svc.WriteSkyMpClientSettingsAsync(skyrim, ticket)).Success);

            using var doc = JsonDocument.Parse(await File.ReadAllTextAsync(SettingsPath(skyrim)));
            Assert.Equal(ProductionEndpoints.ServerAddress, doc.RootElement.GetProperty("server-ip").GetString());
            Assert.Equal(ProductionEndpoints.ServerPort, doc.RootElement.GetProperty("server-port").GetInt32());
            Assert.Equal(ProductionEndpoints.ApiBaseUrl, doc.RootElement.GetProperty("master").GetString());
            Assert.Equal(ProductionEndpoints.GameServerId, doc.RootElement.GetProperty("server-master-key").GetString());
            Assert.True(doc.RootElement.GetProperty("server-info-ignore").GetBoolean());
            Assert.False(doc.RootElement.TryGetProperty("endpoint", out _));
        }
        finally
        {
            TryDelete(root);
        }
    }

    [Fact]
    public async Task Write_fails_when_file_locked()
    {
        var (root, skyrim, svc) = CreateFixture();
        FileStream? lockStream = null;
        try
        {
            var path = SettingsPath(skyrim);
            await File.WriteAllTextAsync(path, OtherRpSettings180(), new UTF8Encoding(false));
            lockStream = new FileStream(path, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
            var result = await svc.WriteSkyMpClientSettingsAsync(skyrim, Ticket());
            Assert.False(result.Success);
            Assert.Equal("Não foi possível criar a configuração do cliente.", result.Message);
        }
        finally
        {
            lockStream?.Dispose();
            TryDelete(root);
        }
    }

    [Fact]
    public async Task Write_blocks_path_traversal_skyrim_root()
    {
        var svc = new DynamicClientConfigurationService(new FakeLogger());
        // Caminho inexistente / inválido
        var result = await svc.WriteSkyMpClientSettingsAsync(@"C:\crows-rp-no-such\" + Guid.NewGuid(), Ticket());
        Assert.False(result.Success);
    }

    [Fact]
    public async Task ClientProfile_skips_dynamic_settings_size_mismatch()
    {
        var root = Path.Combine(Path.GetTempPath(), "crows-profile-dyn-" + Guid.NewGuid().ToString("N"));
        var official = Path.Combine(root, "official");
        var skyrim = Path.Combine(root, "skyrim");
        Directory.CreateDirectory(Path.Combine(official, "Data", "Platform", "Plugins"));
        Directory.CreateDirectory(Path.Combine(skyrim, "Data", "Platform", "Plugins"));

        var staticRel = "Data/Platform/Plugins/skymp5-client.js";
        var staticBytes = Encoding.UTF8.GetBytes("official-js");
        await File.WriteAllBytesAsync(Path.Combine(official, staticRel.Replace('/', Path.DirectorySeparatorChar)), staticBytes);
        await File.WriteAllBytesAsync(Path.Combine(skyrim, staticRel.Replace('/', Path.DirectorySeparatorChar)), staticBytes);

        var settingsRel = "Data/Platform/Plugins/skymp5-client-settings.txt";
        var officialSettings = Encoding.UTF8.GetBytes("""{"gameData":{},"master":"http://x","server-ip":"1.1.1.1","server-master-key":"k","server-info-ignore":true,"server-port":1}""");
        var foreignSettings = Encoding.UTF8.GetBytes(OtherRpSettings180());
        await File.WriteAllBytesAsync(Path.Combine(official, settingsRel.Replace('/', Path.DirectorySeparatorChar)), officialSettings);
        await File.WriteAllBytesAsync(Path.Combine(skyrim, settingsRel.Replace('/', Path.DirectorySeparatorChar)), foreignSettings);

        var manifest = new
        {
            version = "1",
            packageId = "crows-rp-client",
            files = new object[]
            {
                new
                {
                    relativeDestination = staticRel,
                    sha256 = Convert.ToHexString(SHA256.HashData(staticBytes)),
                    size = staticBytes.LongLength,
                    required = true,
                    type = "static"
                },
                new
                {
                    relativeDestination = settingsRel,
                    sha256 = Convert.ToHexString(SHA256.HashData(officialSettings)),
                    size = officialSettings.LongLength,
                    required = true,
                    type = "dynamic",
                    owner = "CrowsRP"
                }
            }
        };
        await File.WriteAllTextAsync(Path.Combine(official, "manifest.json"), JsonSerializer.Serialize(manifest));

        var svc = new ClientProfileService(
            new FakeConfig(new AppConfig { SkyrimPath = skyrim, SkyMpClientPath = official }),
            new FakeLogger());

        var result = await svc.EnsureReadyAsync(skyrim);
        Assert.True(result.Success, result.Message + " | " + string.Join("; ", result.Errors));
        // Arquivo estrangeiro NÃO foi sobrescrito pelo prepare estático
        Assert.Equal(foreignSettings, await File.ReadAllBytesAsync(Path.Combine(skyrim, settingsRel.Replace('/', Path.DirectorySeparatorChar))));

        TryDelete(root);
    }

    private static void TryDelete(string root)
    {
        try { Directory.Delete(root, recursive: true); } catch { /* ignore */ }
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
