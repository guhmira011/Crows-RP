using System.IO;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace SkyrimRPLauncher.Models;

/// <summary>
/// Host público do servidor. Preferir <c>public-host.settings.json</c> (copiado do .example)
/// ao lado do executável ou em AppContext.BaseDirectory — assim cada host muda só o JSON.
/// </summary>
public sealed class PublicHostSettings
{
    [JsonPropertyName("serverAddress")]
    public string ServerAddress { get; set; } = "127.0.0.1";

    [JsonPropertyName("serverPort")]
    public int ServerPort { get; set; } = 4000;

    [JsonPropertyName("apiBaseUrl")]
    public string ApiBaseUrl { get; set; } = "http://127.0.0.1:8080";

    [JsonPropertyName("updateSource")]
    public string UpdateSource { get; set; } = "http://127.0.0.1:8090";

    [JsonPropertyName("clientPackageFeed")]
    public string ClientPackageFeed { get; set; } = "http://127.0.0.1:8090/client";

    [JsonPropertyName("modlistFeed")]
    public string ModlistFeed { get; set; } = "http://127.0.0.1:8090/mods";

    [JsonPropertyName("gameServerId")]
    public string GameServerId { get; set; } = "skyrp-local-1";

    [JsonPropertyName("updateChannel")]
    public string UpdateChannel { get; set; } = UpdateChannels.Stable;

    public static PublicHostSettings Load()
    {
        foreach (var path in CandidatePaths())
        {
            if (!File.Exists(path))
                continue;
            try
            {
                var json = File.ReadAllText(path);
                var parsed = JsonSerializer.Deserialize<PublicHostSettings>(json);
                if (parsed is null)
                    continue;
                if (string.IsNullOrWhiteSpace(parsed.ServerAddress) ||
                    parsed.ServerAddress.Contains("SEU_IP", StringComparison.OrdinalIgnoreCase))
                    continue;
                NormalizeDerivedUrls(parsed);
                return parsed;
            }
            catch
            {
                // tenta próximo caminho
            }
        }

        return new PublicHostSettings();
    }

    private static void NormalizeDerivedUrls(PublicHostSettings s)
    {
        var host = s.ServerAddress.Trim();
        if (string.IsNullOrWhiteSpace(s.ApiBaseUrl) || s.ApiBaseUrl.Contains("SEU_IP", StringComparison.OrdinalIgnoreCase))
            s.ApiBaseUrl = $"http://{host}:8080";
        if (string.IsNullOrWhiteSpace(s.UpdateSource) || s.UpdateSource.Contains("SEU_IP", StringComparison.OrdinalIgnoreCase))
            s.UpdateSource = $"http://{host}:8090";
        if (string.IsNullOrWhiteSpace(s.ClientPackageFeed) || s.ClientPackageFeed.Contains("SEU_IP", StringComparison.OrdinalIgnoreCase))
            s.ClientPackageFeed = $"http://{host}:8090/client";
        if (string.IsNullOrWhiteSpace(s.ModlistFeed) || s.ModlistFeed.Contains("SEU_IP", StringComparison.OrdinalIgnoreCase))
            s.ModlistFeed = $"http://{host}:8090/mods";
        if (s.ServerPort <= 0)
            s.ServerPort = 4000;
        if (string.IsNullOrWhiteSpace(s.GameServerId))
            s.GameServerId = "skyrp-local-1";
        s.UpdateChannel = UpdateChannels.Normalize(s.UpdateChannel);
    }

    private static IEnumerable<string> CandidatePaths()
    {
        // Só ao lado do executável (publish/dev output). Evita testes pegarem JSON do clone.
        var baseDir = AppContext.BaseDirectory;
        yield return Path.Combine(baseDir, "public-host.settings.json");
        yield return Path.Combine(baseDir, "public-host.settings.example.json");
    }
}
