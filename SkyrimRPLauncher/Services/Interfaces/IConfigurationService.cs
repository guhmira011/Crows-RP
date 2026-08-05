using SkyrimRPLauncher.Models;

namespace SkyrimRPLauncher.Services.Interfaces;

public interface IConfigurationService
{
    AppConfig Config { get; }
    Task LoadAsync();
    Task SaveAsync();
    void UpdateSkyrimPath(string path);
    void Apply(Action<AppConfig> update);
}
