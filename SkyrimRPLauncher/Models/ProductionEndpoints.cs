namespace SkyrimRPLauncher.Models;

/// <summary>
/// Endpoints fixos do servidor público. Clientes não configuram IP/porta/API.
/// </summary>
public static class ProductionEndpoints
{
    public const string ServerAddress = "152.243.189.244";
    public const int ServerPort = 4000;
    public const string ApiBaseUrl = "http://152.243.189.244:8080";
    public const string GameServerId = "skyrp-local-1";

    /// <summary>Feed Velopack (HTTP). Pacotes servidos na porta 8090 do host público.</summary>
    public const string UpdateSource = "http://152.243.189.244:8090";

    /// <summary>Feed do pacote oficial do cliente (~377 MB). Separado do Velopack.</summary>
    public const string ClientPackageFeed = "http://152.243.189.244:8090/client";

    /// <summary>Feed da modlist Crows RP. Separado do Velopack e do pacote de cliente.</summary>
    public const string ModlistFeed = "http://152.243.189.244:8090/mods";

    public const string DefaultUpdateChannel = UpdateChannels.Stable;

    public static string ServerEndpointText => $"{ServerAddress}:{ServerPort}";

    public static void Apply(AppConfig config)
    {
        config.ServerAddress = ServerAddress;
        config.ServerPort = ServerPort;
        config.ApiBaseUrl = ApiBaseUrl;
        config.GameServerId = GameServerId;
        if (string.IsNullOrWhiteSpace(config.UpdateSource))
            config.UpdateSource = UpdateSource;
        if (string.IsNullOrWhiteSpace(config.UpdateChannel))
            config.UpdateChannel = DefaultUpdateChannel;
    }
}
