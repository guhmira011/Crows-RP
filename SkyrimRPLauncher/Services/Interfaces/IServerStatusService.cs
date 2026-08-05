using SkyrimRPLauncher.Models;

namespace SkyrimRPLauncher.Services.Interfaces;

public interface IServerStatusService
{
    Task<ServerStatus> GetServerStatusAsync(
        string host,
        int port,
        CancellationToken cancellationToken = default);
}
