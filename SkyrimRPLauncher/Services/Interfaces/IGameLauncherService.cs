using SkyrimRPLauncher.Models;

namespace SkyrimRPLauncher.Services.Interfaces;

public interface IGameLauncherService
{
    Task<LaunchResult> LaunchAsync(LaunchProfile profile, CancellationToken cancellationToken = default);
}
