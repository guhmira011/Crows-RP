using SkyrimRPLauncher.Models;

namespace SkyrimRPLauncher.Services.Interfaces;

public interface ILaunchProfileService
{
    LaunchProfile CreateVanillaProfile(AppConfig config);
    LaunchProfile CreateSkyMpProfile(AppConfig config);
    LaunchProfile CreateSelectedProfile(AppConfig config);
    LaunchProfileValidationResult ValidateProfile(LaunchProfile profile);
}
