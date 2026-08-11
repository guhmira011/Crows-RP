namespace SkyrimRPLauncher.Models;

/// <summary>
/// Endpoints do servidor público.
/// Configure o IP em <c>public-host.settings.json</c> (veja o .example) — não precisa recompilar
/// se o JSON estiver ao lado do launcher. Fallback: 127.0.0.1 para dev local.
/// </summary>
public static class ProductionEndpoints
{
    private static readonly PublicHostSettings Host = PublicHostSettings.Load();

    public static string ServerAddress => Host.ServerAddress;
    public static int ServerPort => Host.ServerPort;
    public static string ApiBaseUrl => Host.ApiBaseUrl;
    public static string GameServerId => Host.GameServerId;
    public static string UpdateSource => Host.UpdateSource;
    public static string ClientPackageFeed => Host.ClientPackageFeed;
    public static string ModlistFeed => Host.ModlistFeed;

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
