using System.Net.Http;
using SkyrimRPLauncher.Models;

namespace SkyrimRPLauncher.Services.Interfaces;

public interface IAuthenticationService
{
    bool IsAuthenticated { get; }
    AuthenticatedAccount? Account { get; }
    string? AccessToken { get; }
    Task<(bool Ok, string? Error)> RegisterAsync(string username, string email, string password, CancellationToken ct = default);
    Task<(bool Ok, string? Error)> LoginAsync(string login, string password, bool rememberMe, CancellationToken ct = default);
    Task<bool> TryRestoreSessionAsync(CancellationToken ct = default);
    Task<AuthenticatedAccount?> FetchProfileAsync(CancellationToken ct = default);
    Task LogoutAsync(CancellationToken ct = default);
    HttpRequestMessage Authorized(HttpMethod method, string path);
}

public interface ICharacterService
{
    Task<IReadOnlyList<CharacterSummary>> ListAsync(CancellationToken ct = default);
    Task<CharacterSummary> CreateAsync(string name, int slotNumber, CancellationToken ct = default);
    Task SelectAsync(Guid characterId, CancellationToken ct = default);
}

public interface IGameTicketService
{
    Task<GameConnectionTicket> IssueAsync(CancellationToken ct = default);
    void WriteProvisionalTicketFiles(GameConnectionTicket ticket, string skyrimPath);
    void ClearProvisionalTicketFiles(string? skyrimPath);
}

public interface ISecureTokenStorageService
{
    void SaveRefreshToken(string refreshToken);
    string? LoadRefreshToken();
    void ClearRefreshToken();
}
