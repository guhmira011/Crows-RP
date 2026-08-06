namespace SkyrimRPLauncher.Models;

public sealed class AppConfig
{
    public string SkyrimPath { get; set; } = string.Empty;
    public string SkyMpClientPath { get; set; } = string.Empty;
    public string SkyMpExecutable { get; set; } = string.Empty;
    public string SkyMpArguments { get; set; } = string.Empty;
    public string SkyMpWorkingDirectory { get; set; } = string.Empty;
    public string ServerAddress { get; set; } = ProductionEndpoints.ServerAddress;
    public int ServerPort { get; set; } = ProductionEndpoints.ServerPort;
    public string ApiBaseUrl { get; set; } = ProductionEndpoints.ApiBaseUrl;
    /// <summary>Deve coincidir com GAME_SERVER_ID / masterKey do servidor SkyMP.</summary>
    public string GameServerId { get; set; } = ProductionEndpoints.GameServerId;
    public string LaunchMode { get; set; } = LaunchModes.SkyMp;
    public string LauncherVersion { get; set; } = "0.1.0";
    public string UpdateChannel { get; set; } = UpdateChannels.Stable;
    public string UpdateSource { get; set; } = ProductionEndpoints.UpdateSource;
    /// <summary>Quando true, a UI permite trocar stable/beta/development.</summary>
    public bool AllowChannelSelection { get; set; }

    /// <summary>Canal da modlist (independente do canal do launcher; default alinhado).</summary>
    public string ModlistChannel { get; set; } = UpdateChannels.Stable;

    /// <summary>Quando true, a UI permite trocar o canal da modlist.</summary>
    public bool AllowModlistChannelSelection { get; set; }

    /// <summary>
    /// Permite SkyMpClientPath / runtime/client-staging. Em Release o padrão é false.
    /// Builds DEBUG começam com true via ConfigurationService.
    /// </summary>
    public bool DeveloperMode { get; set; }
}
