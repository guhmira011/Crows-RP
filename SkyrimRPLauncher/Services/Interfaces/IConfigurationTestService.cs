using SkyrimRPLauncher.Models;

namespace SkyrimRPLauncher.Services.Interfaces;

public interface IConfigurationTestService
{
    Task<ConfigurationTestResult> TestAsync(AppConfig config, CancellationToken cancellationToken = default);
}
