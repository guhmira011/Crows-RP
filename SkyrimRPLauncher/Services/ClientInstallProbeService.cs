using System.IO;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

/// <summary>
/// Probe de instalação para diagnosticar menu preso / cliente incompleto.
/// </summary>
public sealed class ClientInstallProbeService : IClientInstallProbeService
{
    private static readonly string[] CriticalSkyrimFiles =
    {
        "skse64_loader.exe",
        "skse64_1_6_1170.dll",
        "Data/Platform/Plugins/skymp5-client.js",
        "Data/Platform/Plugins/skymp5-client-settings.txt",
        "Data/Platform/Plugins/crows-ui-client.js",
        "Data/Platform/Plugins/skyrp-auth-bootstrap.js",
        "Data/SKSE/Plugins/SkyrimPlatform.dll",
        "Data/SKSE/Plugins/MpClientPlugin.dll",
        "Data/SKSE/Plugins/versionlib-1-6-1170-0.bin",
        "Data/Scripts/TESModPlatform.pex",
        "Data/Scripts/Form.pex",
        "Data/Scripts/Cell.pex",
        "Data/Scripts/ObjectReference.pex",
        "Data/Scripts/Actor.pex"
    };

    private readonly IHttpClientFactory _httpClientFactory;
    private readonly ILoggingService _logger;

    public ClientInstallProbeService(IHttpClientFactory httpClientFactory, ILoggingService logger)
    {
        _httpClientFactory = httpClientFactory;
        _logger = logger;
    }

    public async Task<ClientInstallProbeResult> RunAsync(
        AppConfig config,
        CancellationToken cancellationToken = default)
    {
        var items = new List<ClientInstallProbeItem>();
        var skyrim = (config.SkyrimPath ?? string.Empty).Trim();

        items.Add(Check(
            "Launcher",
            "Endpoints",
            true,
            $"api={ProductionEndpoints.ApiBaseUrl} | feed={ProductionEndpoints.ClientPackageFeed} | " +
            $"game={ProductionEndpoints.ServerAddress}:{ProductionEndpoints.ServerPort} | " +
            $"channel={ProductionEndpoints.DefaultUpdateChannel}"));

        items.Add(Check(
            "Launcher",
            "Canal update",
            true,
            $"updateSource={ProductionEndpoints.UpdateSource} channel={config.UpdateChannel}"));

        ProbeOfficialPackage(items);
        ProbeSkyrimTree(skyrim, items);
        ProbeSettings(skyrim, items);
        ProbeSkseLogs(items);
        ProbeTicket(items);
        await ProbeRemoteFeedsAsync(items, cancellationToken).ConfigureAwait(false);

        var criticalFail = items.Any(i =>
            !i.Success &&
            i.Category is "Skyrim" or "Platform" or "Feed");
        var overall = !criticalFail;

        var reportPath = WriteReport(items, overall, skyrim);
        var summary = BuildSummary(items, reportPath);
        _logger.Info($"Install probe concluído ok={overall} report={reportPath}");

        return new ClientInstallProbeResult
        {
            OverallSuccess = overall,
            Summary = summary,
            ReportPath = reportPath,
            Items = items
        };
    }

    private void ProbeOfficialPackage(List<ClientInstallProbeItem> items)
    {
        var root = ClientProfilePaths.OfficialCurrent;
        var metaPath = Path.Combine(root, "package-meta.json");
        var manifestPath = Path.Combine(root, "manifest.json");

        if (!Directory.Exists(root))
        {
            items.Add(Check("Pacote", "official/current", false, "pasta ausente — launcher ainda não baixou"));
            return;
        }

        items.Add(Check("Pacote", "official/current", true, root));

        if (File.Exists(metaPath))
        {
            try
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(metaPath, Encoding.UTF8));
                var ver = doc.RootElement.TryGetProperty("version", out var v) ? v.GetString() : "?";
                items.Add(Check("Pacote", "package-meta", true, $"version={ver}"));
            }
            catch (Exception ex)
            {
                items.Add(Check("Pacote", "package-meta", false, ex.Message));
            }
        }
        else
        {
            items.Add(Check("Pacote", "package-meta", false, "ausente"));
        }

        if (!File.Exists(manifestPath))
        {
            items.Add(Check("Pacote", "manifest", false, "manifest.json ausente"));
            return;
        }

        var validation = ClientManifestValidator.ValidateOfficialClientPackage(root);
        items.Add(Check(
            "Pacote",
            "validação manifesto",
            validation.Success,
            validation.Success
                ? "OK"
                : Truncate(validation.Message + " | " + string.Join("; ", validation.Errors.Take(3)), 240)));
    }

    private static void ProbeSkyrimTree(string skyrim, List<ClientInstallProbeItem> items)
    {
        if (string.IsNullOrWhiteSpace(skyrim) || !Directory.Exists(skyrim))
        {
            items.Add(Check("Skyrim", "pasta", false, "SkyrimPath inválida"));
            return;
        }

        items.Add(Check("Skyrim", "pasta", true, skyrim));

        foreach (var rel in CriticalSkyrimFiles)
        {
            var full = Path.Combine(skyrim, rel.Replace('/', Path.DirectorySeparatorChar));
            var exists = File.Exists(full);
            var category = rel.Contains("Platform", StringComparison.OrdinalIgnoreCase) ||
                           rel.Contains("SKSE", StringComparison.OrdinalIgnoreCase)
                ? "Platform"
                : "Skyrim";
            var detail = exists
                ? $"{new FileInfo(full).Length} bytes"
                : "AUSENTE — extrair pacote completo ou jogar pelo launcher";
            items.Add(Check(category, rel, exists, detail));
        }

        var dist = Path.Combine(skyrim, "Data", "Platform", "Distribution");
        items.Add(Check(
            "Platform",
            "Data/Platform/Distribution",
            Directory.Exists(dist),
            Directory.Exists(dist) ? "OK" : "AUSENTE (CEF/runtime)"));

        var pluginsDev = Path.Combine(skyrim, "Data", "Platform", "PluginsDev");
        items.Add(Check(
            "Platform",
            "PluginsDev",
            Directory.Exists(pluginsDev),
            Directory.Exists(pluginsDev) ? "OK" : "ausente (pode gerar erro DirectoryMonitor)"));

        var probeJs = Path.Combine(skyrim, "Data", "Platform", "Plugins", "crows-client-probe.js");
        items.Add(Check(
            "Probe",
            "crows-client-probe.js",
            File.Exists(probeJs),
            File.Exists(probeJs)
                ? $"{new FileInfo(probeJs).Length} bytes"
                : "ausente — atualize o pacote cliente para gerar log in-game"));
    }

    private static void ProbeSettings(string skyrim, List<ClientInstallProbeItem> items)
    {
        if (string.IsNullOrWhiteSpace(skyrim))
            return;

        var settings = Path.Combine(skyrim, "Data", "Platform", "Plugins", "skymp5-client-settings.txt");
        if (!File.Exists(settings))
        {
            items.Add(Check("Settings", "skymp5-client-settings.txt", false, "ausente na pasta do Skyrim"));
            return;
        }

        try
        {
            var text = File.ReadAllText(settings, Encoding.UTF8);
            var hasHost = text.Contains("server-ip", StringComparison.OrdinalIgnoreCase) ||
                          text.Contains("\"ip\"", StringComparison.OrdinalIgnoreCase) ||
                          text.Contains(ProductionEndpoints.ServerAddress, StringComparison.OrdinalIgnoreCase);
            var hasExpected = text.Contains(ProductionEndpoints.ServerAddress, StringComparison.OrdinalIgnoreCase);
            items.Add(Check(
                "Settings",
                "skymp5-client-settings.txt",
                hasHost,
                hasExpected
                    ? $"OK contém {ProductionEndpoints.ServerAddress}"
                    : Truncate("existe mas IP esperado não encontrado: " + text.Replace('\r', ' ').Replace('\n', ' '), 200)));
        }
        catch (Exception ex)
        {
            items.Add(Check("Settings", "skymp5-client-settings.txt", false, ex.Message));
        }
    }

    private static void ProbeSkseLogs(List<ClientInstallProbeItem> items)
    {
        var docs = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
        var skseDir = Path.Combine(docs, "My Games", "Skyrim Special Edition", "SKSE");
        if (!Directory.Exists(skseDir))
        {
            items.Add(Check("Logs", "SKSE folder", false, "ainda não criada — abra o jogo uma vez"));
            return;
        }

        var files = Directory.GetFiles(skseDir, "*.log")
            .Select(f => new FileInfo(f))
            .OrderByDescending(f => f.LastWriteTimeUtc)
            .Take(8)
            .ToList();

        items.Add(Check(
            "Logs",
            "SKSE folder",
            true,
            skseDir));

        if (files.Count == 0)
        {
            items.Add(Check("Logs", "*.log", false, "nenhum .log — Platform pode não ter rodado"));
            return;
        }

        foreach (var f in files)
        {
            items.Add(Check(
                "Logs",
                f.Name,
                true,
                $"{f.Length} bytes | {f.LastWriteTime:yyyy-MM-dd HH:mm:ss}"));
        }

        var platformLog = files.FirstOrDefault(f =>
            f.Name.Contains("skyrim-platform", StringComparison.OrdinalIgnoreCase));
        items.Add(Check(
            "Logs",
            "skyrim-platform.log",
            platformLog is not null,
            platformLog is null
                ? "AUSENTE — JS/Platform provavelmente não iniciou (falta Plugins/CEF)"
                : "presente"));

        var probeLog = files.FirstOrDefault(f =>
            f.Name.Contains("crows-client-probe", StringComparison.OrdinalIgnoreCase));
        // Não marca FAIL: o .log só nasce depois de entrar no jogo.
        items.Add(Check(
            "Logs",
            "crows-client-probe.log",
            true,
            probeLog is null
                ? "INFO: ainda não gerado. Entre no jogo (JOGAR), espere ~30s no menu " +
                  "(deve aparecer texto amarelo 'CROWS PROBE'), feche e diagnostique de novo."
                : $"ok {probeLog.LastWriteTime:HH:mm:ss} size={probeLog.Length}"));

        var uiLog = files.FirstOrDefault(f =>
            f.Name.Equals("crows-ui.log", StringComparison.OrdinalIgnoreCase));
        items.Add(Check(
            "Logs",
            "crows-ui.log",
            true,
            uiLog is null
                ? "INFO: ausente até a UI rodar in-game"
                : $"ok {uiLog.LastWriteTime:HH:mm:ss}"));
    }

    private static void ProbeTicket(List<ClientInstallProbeItem> items)
    {
        var ticket = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "SkyrimRP",
            "Session",
            "game-ticket.json");
        items.Add(Check(
            "Sessão",
            "game-ticket.json",
            File.Exists(ticket),
            File.Exists(ticket)
                ? $"presente ({new FileInfo(ticket).LastWriteTime:yyyy-MM-dd HH:mm:ss})"
                : "ausente — faça login + JOGAR no launcher"));
    }

    private async Task ProbeRemoteFeedsAsync(List<ClientInstallProbeItem> items, CancellationToken ct)
    {
        try
        {
            var http = _httpClientFactory.CreateClient("CrowsRpClientPackage");
            var url = ProductionEndpoints.ClientPackageFeed.TrimEnd('/') + "/package.json";
            using var res = await http.GetAsync(url, ct).ConfigureAwait(false);
            if (!res.IsSuccessStatusCode)
            {
                items.Add(Check("Feed", "client/package.json", false, $"HTTP {(int)res.StatusCode}"));
                return;
            }

            await using var stream = await res.Content.ReadAsStreamAsync(ct).ConfigureAwait(false);
            using var doc = await JsonDocument.ParseAsync(stream, cancellationToken: ct).ConfigureAwait(false);
            var ver = doc.RootElement.TryGetProperty("version", out var v) ? v.GetString() : "?";
            var file = doc.RootElement.TryGetProperty("fileName", out var f) ? f.GetString() : "?";
            items.Add(Check("Feed", "client/package.json", true, $"version={ver} file={file}"));
        }
        catch (Exception ex)
        {
            items.Add(Check("Feed", "client/package.json", false, Truncate(ex.Message, 180)));
        }

        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(6) };
            var api = ProductionEndpoints.ApiBaseUrl.TrimEnd('/') + "/health";
            using var res = await http.GetAsync(api, ct).ConfigureAwait(false);
            items.Add(Check("Feed", "API /health", res.IsSuccessStatusCode, $"HTTP {(int)res.StatusCode}"));
        }
        catch (Exception ex)
        {
            items.Add(Check("Feed", "API /health", false, Truncate(ex.Message, 180)));
        }
    }

    private static ClientInstallProbeItem Check(string category, string name, bool ok, string detail) =>
        new()
        {
            Category = category,
            Name = name,
            Success = ok,
            Detail = detail
        };

    private static string WriteReport(IReadOnlyList<ClientInstallProbeItem> items, bool overall, string skyrim)
    {
        AppPaths.EnsureDirectories();
        var latest = Path.Combine(AppPaths.LogsDirectory, "install-probe-latest.txt");
        var stamped = Path.Combine(
            AppPaths.LogsDirectory,
            $"install-probe-{DateTime.Now:yyyyMMdd-HHmmss}.txt");

        var sb = new StringBuilder();
        sb.AppendLine("CROWS RP — Install Probe");
        sb.AppendLine($"utc={DateTime.UtcNow:o}");
        sb.AppendLine($"local={DateTime.Now:yyyy-MM-dd HH:mm:ss}");
        sb.AppendLine($"overall={(overall ? "OK" : "FAIL")}");
        sb.AppendLine($"skyrim={skyrim}");
        sb.AppendLine($"api={ProductionEndpoints.ApiBaseUrl}");
        sb.AppendLine($"clientFeed={ProductionEndpoints.ClientPackageFeed}");
        sb.AppendLine($"game={ProductionEndpoints.ServerAddress}:{ProductionEndpoints.ServerPort}");
        sb.AppendLine();
        sb.AppendLine("Envie este arquivo se precisar de suporte.");
        sb.AppendLine(new string('-', 72));

        foreach (var i in items)
        {
            var mark = i.Success ? "OK  " : "FAIL";
            sb.AppendLine($"[{mark}] [{i.Category}] {i.Name}");
            sb.AppendLine($"       {i.Detail}");
        }

        var text = sb.ToString();
        File.WriteAllText(latest, text, new UTF8Encoding(false));
        File.WriteAllText(stamped, text, new UTF8Encoding(false));
        return latest;
    }

    private static string BuildSummary(IReadOnlyList<ClientInstallProbeItem> items, string reportPath)
    {
        var sb = new StringBuilder();
        var fails = items.Where(i => !i.Success).ToList();
        sb.AppendLine(fails.Count == 0 ? "Diagnóstico OK." : $"Diagnóstico: {fails.Count} pendência(s).");
        foreach (var f in fails.Take(12))
            sb.AppendLine($"• [{f.Category}] {f.Name}: {f.Detail}");
        if (fails.Count > 12)
            sb.AppendLine($"• … +{fails.Count - 12} itens");
        sb.AppendLine();
        sb.AppendLine($"Relatório: {reportPath}");
        return sb.ToString().TrimEnd();
    }

    private static string Truncate(string s, int max) =>
        string.IsNullOrEmpty(s) ? string.Empty : (s.Length <= max ? s : s[..max] + "…");
}
