using SkyrimRPLauncher.Models;

namespace SkyrimRPLauncher.Services.Interfaces;

public interface IClientInstallProbeService
{
    /// <summary>
    /// Diagnóstico completo da instalação (launcher + pasta do Skyrim + feeds).
    /// Grava relatório em %AppData%\SkyrimRP\Launcher\Logs\install-probe-latest.txt
    /// </summary>
    Task<ClientInstallProbeResult> RunAsync(
        AppConfig config,
        CancellationToken cancellationToken = default);
}
