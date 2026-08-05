using System.Net.Http;
using System.Text.Json;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

/// <summary>
/// Cliente para GET /api/v1/launcher/version-policy.
/// Endpoint do backend ainda pode não existir — falhas são tratadas como "sem política".
/// </summary>
public sealed class LauncherVersionPolicyService : ILauncherVersionPolicyService
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true
    };

    private readonly HttpClient _http;
    private readonly ILoggingService _logger;

    public LauncherVersionPolicyService(IHttpClientFactory httpClientFactory, ILoggingService logger)
    {
        _http = httpClientFactory.CreateClient("SkyrimRpApi");
        _logger = logger;
    }

    public async Task<LauncherVersionPolicy?> FetchPolicyAsync(CancellationToken cancellationToken = default)
    {
        try
        {
            using var res = await _http.GetAsync("/api/v1/launcher/version-policy", cancellationToken)
                .ConfigureAwait(false);
            if (!res.IsSuccessStatusCode)
                return null;

            await using var stream = await res.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
            return await JsonSerializer.DeserializeAsync<LauncherVersionPolicy>(stream, JsonOptions, cancellationToken)
                .ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            _logger.Warning($"version-policy fetch skipped: {ex.GetType().Name}");
            return null;
        }
    }
}
