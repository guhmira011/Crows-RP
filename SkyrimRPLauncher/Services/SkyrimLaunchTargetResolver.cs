using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

/// <summary>
/// Resolução atual: SkyrimSE.exe.
/// Futuramente pode priorizar SkyMP/SKSE/bootstrap sem alterar o restante do app.
/// </summary>
public sealed class SkyrimLaunchTargetResolver : ILaunchTargetResolver
{
    public LaunchRequest? Resolve(string skyrimInstallPath)
    {
        if (string.IsNullOrWhiteSpace(skyrimInstallPath))
            return null;

        var executable = SkyrimPaths.GetExecutablePath(skyrimInstallPath);

        return new LaunchRequest
        {
            WorkingDirectory = skyrimInstallPath,
            ExecutablePath = executable,
            Arguments = string.Empty
        };
    }
}
