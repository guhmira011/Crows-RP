using System.IO;
using System.Net.Http;
using System.Text;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class ConfigurationTestService : IConfigurationTestService
{
    private readonly ISkyrimDetectionService _skyrimDetection;
    private readonly ISkyMpDetectionService _skyMpDetection;
    private readonly IServerStatusService _serverStatus;
    private readonly ILoggingService _logger;

    public ConfigurationTestService(
        ISkyrimDetectionService skyrimDetection,
        ISkyMpDetectionService skyMpDetection,
        IServerStatusService serverStatus,
        ILoggingService logger)
    {
        _skyrimDetection = skyrimDetection;
        _skyMpDetection = skyMpDetection;
        _serverStatus = serverStatus;
        _logger = logger;
    }

    public async Task<ConfigurationTestResult> TestAsync(AppConfig config, CancellationToken cancellationToken = default)
    {
        var items = new List<ConfigurationCheckItem>();

        var skyrimOk = _skyrimDetection.ValidatePath(config.SkyrimPath) is not null;
        items.Add(new ConfigurationCheckItem
        {
            Name = "Skyrim",
            Success = skyrimOk,
            Detail = skyrimOk ? "OK" : "não encontrado"
        });

        if (config.DeveloperMode)
            AddDeveloperClientChecks(config, items);
        else
            AddProductionClientChecks(config, items);

        var hostOk = NetworkValidation.IsValidHost(config.ServerAddress);
        var portOk = NetworkValidation.IsValidPort(config.ServerPort);

        ConfigurationCheckItem serverItem;
        if (!hostOk || !portOk)
        {
            serverItem = new ConfigurationCheckItem
            {
                Name = "Servidor",
                Success = false,
                Detail = "indisponível"
            };
        }
        else
        {
            var status = await _serverStatus
                .GetServerStatusAsync(config.ServerAddress, config.ServerPort, cancellationToken)
                .ConfigureAwait(false);

            serverItem = new ConfigurationCheckItem
            {
                Name = "Servidor",
                Success = status.IsOnline,
                Detail = status.IsOnline
                    ? $"ONLINE{(status.Ping.HasValue ? $" | Ping: {status.Ping} ms" : string.Empty)}"
                    : "OFFLINE"
            };

            if (status.IsOnline && status.Ping.HasValue)
            {
                items.Add(new ConfigurationCheckItem
                {
                    Name = "Ping",
                    Success = true,
                    Detail = $"{status.Ping} ms"
                });
            }
        }

        items.Add(serverItem);

        var apiUrl = (config.ApiBaseUrl ?? string.Empty).Trim().TrimEnd('/');
        if (!NetworkValidation.IsValidHttpBaseUrl(apiUrl))
        {
            items.Add(new ConfigurationCheckItem
            {
                Name = "API",
                Success = false,
                Detail = "indisponível"
            });
        }
        else
        {
            try
            {
                using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
                using var res = await http.GetAsync($"{apiUrl}/health", cancellationToken).ConfigureAwait(false);
                items.Add(new ConfigurationCheckItem
                {
                    Name = "API",
                    Success = res.IsSuccessStatusCode,
                    Detail = res.IsSuccessStatusCode ? "OK" : "erro"
                });
            }
            catch
            {
                items.Add(new ConfigurationCheckItem
                {
                    Name = "API",
                    Success = false,
                    Detail = "offline"
                });
            }
        }

        var overall = items.Where(i => i.Name is not "Ping").All(i => i.Success);
        var summary = BuildSummary(items);
        _logger.Info($"Teste de configuração concluído. Sucesso={overall}");

        return new ConfigurationTestResult
        {
            OverallSuccess = overall,
            Items = items,
            Summary = summary
        };
    }

    /// <summary>
    /// Produção: cliente vem do pacote oficial (download no JOGAR).
    /// Não exige SkyMpClientPath.
    /// </summary>
    private static void AddProductionClientChecks(AppConfig config, List<ConfigurationCheckItem> items)
    {
        var official = ClientProfilePaths.OfficialCurrent;
        var manifest = Path.Combine(official, "manifest.json");
        if (Directory.Exists(official) && File.Exists(manifest))
        {
            var validation = ClientManifestValidator.ValidateOfficialClientPackage(official);
            items.Add(new ConfigurationCheckItem
            {
                Name = "Cliente Crows RP",
                Success = validation.Success,
                Detail = validation.Success ? "OK (pacote local)" : (validation.Message ?? "pacote inválido")
            });
        }
        else
        {
            items.Add(new ConfigurationCheckItem
            {
                Name = "Cliente Crows RP",
                Success = true,
                Detail = "será baixado ao jogar"
            });
        }

        var skyrim = (config.SkyrimPath ?? string.Empty).Trim();
        var skse = string.IsNullOrEmpty(skyrim)
            ? string.Empty
            : Path.Combine(skyrim, "skse64_loader.exe");
        if (!string.IsNullOrEmpty(skse) && File.Exists(skse))
        {
            items.Add(new ConfigurationCheckItem
            {
                Name = "SKSE",
                Success = true,
                Detail = "OK"
            });
        }
        else
        {
            items.Add(new ConfigurationCheckItem
            {
                Name = "SKSE",
                Success = true,
                Detail = "instalado automaticamente ao jogar"
            });
        }
    }

    private void AddDeveloperClientChecks(AppConfig config, List<ConfigurationCheckItem> items)
    {
        var clientPathOk = !string.IsNullOrWhiteSpace(config.SkyMpClientPath) &&
                           Directory.Exists(config.SkyMpClientPath);
        items.Add(new ConfigurationCheckItem
        {
            Name = "Cliente SkyMP",
            Success = clientPathOk,
            Detail = clientPathOk ? "OK" : "pasta não configurada"
        });

        var candidate = _skyMpDetection.Validate(
            config.SkyMpClientPath,
            config.SkyMpExecutable,
            string.IsNullOrWhiteSpace(config.SkyMpWorkingDirectory) ? null : config.SkyMpWorkingDirectory);

        items.Add(new ConfigurationCheckItem
        {
            Name = "Executável",
            Success = candidate.IsValid,
            Detail = candidate.IsValid ? "OK" : (candidate.ValidationMessage ?? "inválido")
        });
    }

    private static string BuildSummary(IEnumerable<ConfigurationCheckItem> items)
    {
        var sb = new StringBuilder();
        foreach (var item in items)
        {
            if (item.Name == "Ping")
            {
                sb.AppendLine($"Ping: {item.Detail}");
                continue;
            }

            sb.AppendLine($"{item.Name}: {item.Detail}");
        }

        return sb.ToString().TrimEnd();
    }
}
