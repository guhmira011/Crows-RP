using Microsoft.Extensions.DependencyInjection;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Configuration;

public static class ServiceCollectionExtensions
{
    public static IServiceCollection AddLauncherServices(this IServiceCollection services)
    {
        services.AddSingleton<ILoggingService, LoggingService>();
        services.AddSingleton<IConfigurationService, ConfigurationService>();
        services.AddSingleton<ISkyrimDetectionService, SkyrimDetectionService>();
        services.AddSingleton<ISkyMpDetectionService, SkyMpDetectionService>();
        services.AddSingleton<ILaunchProfileService, LaunchProfileService>();
        services.AddSingleton<LaunchArgumentResolver>();
        services.AddSingleton<IProcessRunner, ProcessRunner>();
        services.AddSingleton<IGameLauncherService, GameLauncherService>();
        services.AddSingleton<IServerStatusService, ServerStatusService>();
        services.AddSingleton<IClientProfileService, ClientProfileService>();
        services.AddSingleton<IOfficialClientPackageService, OfficialClientPackageService>();
        services.AddSingleton<IDynamicClientConfigurationService, DynamicClientConfigurationService>();
        services.AddSingleton<IConfigurationTestService, ConfigurationTestService>();
        services.AddSingleton<IClientInstallProbeService, ClientInstallProbeService>();

        services.AddSingleton<IModManifestSignatureService, ModManifestSignatureService>();
        services.AddSingleton<IModStateService, ModStateService>();
        services.AddSingleton<IModlistFeedService, ModlistFeedService>();
        services.AddSingleton<IModSyncPlanner, ModSyncPlanner>();
        services.AddSingleton<IModDownloadService, ModDownloadService>();
        services.AddSingleton<IModPackageService, ModPackageService>();
        services.AddSingleton<IModValidationService, ModValidationService>();
        services.AddSingleton<IModQuarantineService, ModQuarantineService>();
        services.AddSingleton<IPluginLoadOrderService, PluginLoadOrderService>();
        services.AddSingleton<IModInstallationService, ModInstallationService>();
        services.AddSingleton<IModSyncService, ModSyncService>();

        services.AddHttpClient("CrowsRpClientPackage", client =>
        {
            client.BaseAddress = new Uri(ProductionEndpoints.ClientPackageFeed.TrimEnd('/') + "/");
            client.Timeout = TimeSpan.FromMinutes(30);
        });
        services.AddHttpClient("CrowsRpModlist", client =>
        {
            client.BaseAddress = new Uri(ProductionEndpoints.ModlistFeed.TrimEnd('/') + "/");
            client.Timeout = TimeSpan.FromMinutes(30);
        });
        services.AddSingleton<ILaunchTargetResolver, SkyrimLaunchTargetResolver>();

        services.AddSingleton<ISecureTokenStorageService, SecureTokenStorageService>();
        services.AddSingleton<IAuthenticationService, AuthenticationService>();
        services.AddSingleton<IAdminApiService, AdminApiService>();
        services.AddSingleton<ICharacterService, CharacterService>();
        services.AddSingleton<IGameTicketService, GameTicketService>();
        services.AddSingleton<IVelopackUpdateClient, VelopackUpdateClient>();
        services.AddSingleton<ILauncherVersionPolicyService, LauncherVersionPolicyService>();
        services.AddSingleton<IApplicationUpdateService, VelopackApplicationUpdateService>();

        // BaseAddress obrigatório: HttpClient rejeita URI relativa antes dos handlers.
        services.AddHttpClient("SkyrimRpApi", client =>
        {
            client.BaseAddress = new Uri(ProductionEndpoints.ApiBaseUrl.TrimEnd('/') + "/");
            client.Timeout = TimeSpan.FromSeconds(15);
        });

        return services;
    }
}
