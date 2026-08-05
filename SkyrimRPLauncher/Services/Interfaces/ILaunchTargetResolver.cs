using SkyrimRPLauncher.Models;

namespace SkyrimRPLauncher.Services.Interfaces;

/// <summary>
/// Resolve qual executável iniciar. Hoje aponta para SkyrimSE.exe;
/// futuramente pode retornar SkyMP/SKSE/bootstrap.
/// </summary>
public interface ILaunchTargetResolver
{
    LaunchRequest? Resolve(string skyrimInstallPath);
}
