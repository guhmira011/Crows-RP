using System.IO;
using System.Text.Json;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class ConfigurationService : IConfigurationService
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
        PropertyNamingPolicy = null,
        ReadCommentHandling = JsonCommentHandling.Skip,
        AllowTrailingCommas = true
    };

    private readonly ILoggingService _logger;
    private readonly string _configFilePath;
    private AppConfig _config = new();

    public ConfigurationService(ILoggingService logger)
        : this(logger, AppPaths.ConfigFilePath)
    {
    }

    public ConfigurationService(ILoggingService logger, string configFilePath)
    {
        _logger = logger;
        _configFilePath = configFilePath;
    }

    public AppConfig Config => _config;

    public async Task LoadAsync()
    {
        try
        {
            EnsureConfigDirectory();

            if (!File.Exists(_configFilePath))
            {
                _config = CreateDefault();
                await SaveAsync().ConfigureAwait(false);
                _logger.Info("Arquivo de configuração criado.");
                return;
            }

            var json = await File.ReadAllTextAsync(_configFilePath).ConfigureAwait(false);

            if (string.IsNullOrWhiteSpace(json))
            {
                _logger.Warning("Configuração vazia. Recriando com valores padrão.");
                _config = CreateDefault();
                await SaveAsync().ConfigureAwait(false);
                return;
            }

            var loaded = JsonSerializer.Deserialize<AppConfig>(json, JsonOptions);
            if (loaded is null)
            {
                _logger.Warning("Não foi possível desserializar a configuração. Recriando.");
                _config = CreateDefault();
                await SaveAsync().ConfigureAwait(false);
                return;
            }

            // Propriedades ausentes em JSON antigo mantêm defaults do model.
            Normalize(loaded);
            _config = loaded;
            // Garante que configs antigos com 127.0.0.1 gravem o IP público.
            await SaveAsync().ConfigureAwait(false);
            _logger.Info("Configuração carregada.");
        }
        catch (JsonException ex)
        {
            _logger.Error("JSON de configuração corrompido. Recriando com valores padrão.", ex);
            _config = CreateDefault();
            await SaveAsync().ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            _logger.Error("Falha ao carregar configuração. Usando valores padrão.", ex);
            _config = CreateDefault();
        }
    }

    public async Task SaveAsync()
    {
        try
        {
            EnsureConfigDirectory();
            Normalize(_config);
            var json = JsonSerializer.Serialize(_config, JsonOptions);
            await File.WriteAllTextAsync(_configFilePath, json).ConfigureAwait(false);
            _logger.Info("Configuração salva.");
        }
        catch (UnauthorizedAccessException ex)
        {
            _logger.Error("Sem permissão para salvar a configuração.", ex);
            throw;
        }
        catch (Exception ex)
        {
            _logger.Error("Falha ao salvar configuração.", ex);
            throw;
        }
    }

    public void UpdateSkyrimPath(string path)
    {
        _config.SkyrimPath = path?.Trim() ?? string.Empty;
    }

    public void Apply(Action<AppConfig> update)
    {
        update(_config);
        Normalize(_config);
    }

    private void EnsureConfigDirectory()
    {
        var dir = Path.GetDirectoryName(_configFilePath);
        if (!string.IsNullOrWhiteSpace(dir))
            Directory.CreateDirectory(dir);
    }

    private static AppConfig CreateDefault() => new()
    {
        SkyrimPath = string.Empty,
        SkyMpClientPath = string.Empty,
        SkyMpExecutable = string.Empty,
        SkyMpArguments = string.Empty,
        SkyMpWorkingDirectory = string.Empty,
        ServerAddress = ProductionEndpoints.ServerAddress,
        ServerPort = ProductionEndpoints.ServerPort,
        ApiBaseUrl = ProductionEndpoints.ApiBaseUrl,
        GameServerId = ProductionEndpoints.GameServerId,
        LaunchMode = LaunchModes.SkyMp,
        LauncherVersion = "0.1.0",
        UpdateChannel = ProductionEndpoints.DefaultUpdateChannel,
        UpdateSource = ProductionEndpoints.UpdateSource,
        AllowChannelSelection = false,
        ModlistChannel = ProductionEndpoints.DefaultUpdateChannel,
        AllowModlistChannelSelection = false,
#if DEBUG
        DeveloperMode = true,
#else
        DeveloperMode = false,
#endif
    };

    private static void Normalize(AppConfig config)
    {
        config.SkyrimPath ??= string.Empty;
        config.SkyMpClientPath ??= string.Empty;
        config.SkyMpExecutable ??= string.Empty;
        config.SkyMpArguments ??= string.Empty;
        config.SkyMpWorkingDirectory ??= string.Empty;

        // Endpoints públicos fixos — cliente não escolhe IP/API.
        ProductionEndpoints.Apply(config);
        config.UpdateChannel = UpdateChannels.Normalize(config.UpdateChannel);
        if (string.IsNullOrWhiteSpace(config.UpdateSource))
            config.UpdateSource = ProductionEndpoints.UpdateSource;

        if (string.IsNullOrWhiteSpace(config.ModlistChannel))
            config.ModlistChannel = config.UpdateChannel;
        config.ModlistChannel = UpdateChannels.Normalize(config.ModlistChannel);

        config.LaunchMode = LaunchModes.Normalize(config.LaunchMode);

        if (string.IsNullOrWhiteSpace(config.LauncherVersion))
            config.LauncherVersion = "0.1.0";
    }
}
