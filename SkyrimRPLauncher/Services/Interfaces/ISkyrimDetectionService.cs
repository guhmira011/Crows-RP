using SkyrimRPLauncher.Models;

namespace SkyrimRPLauncher.Services.Interfaces;

public interface ISkyrimDetectionService
{
    Task<GameInstallInfo?> DetectAsync();
    GameInstallInfo? ValidatePath(string directory);
}
