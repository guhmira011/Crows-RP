using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class CharacterService : ICharacterService
{
    private readonly HttpClient _http;
    private readonly IAuthenticationService _auth;

    public CharacterService(IHttpClientFactory httpClientFactory, IAuthenticationService auth)
    {
        _http = httpClientFactory.CreateClient("SkyrimRpApi");
        _auth = auth;
    }

    public async Task<IReadOnlyList<CharacterSummary>> ListAsync(CancellationToken ct = default)
    {
        using var req = Authorized(HttpMethod.Get, "/api/v1/characters");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        res.EnsureSuccessStatusCode();
        await using var stream = await res.Content.ReadAsStreamAsync(ct).ConfigureAwait(false);
        var list = await JsonSerializer.DeserializeAsync<List<CharacterDto>>(
                stream,
                new JsonSerializerOptions { PropertyNameCaseInsensitive = true },
                ct)
            .ConfigureAwait(false);
        return (list ?? []).Select(Map).ToList();
    }

    public async Task<CharacterSummary> CreateAsync(string name, int slotNumber, CancellationToken ct = default)
    {
        var payload = JsonSerializer.Serialize(new { name, slotNumber });
        using var req = Authorized(HttpMethod.Post, "/api/v1/characters");
        req.Content = new StringContent(payload, Encoding.UTF8, "application/json");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        res.EnsureSuccessStatusCode();
        await using var stream = await res.Content.ReadAsStreamAsync(ct).ConfigureAwait(false);
        var dto = await JsonSerializer.DeserializeAsync<CharacterDto>(
                stream,
                new JsonSerializerOptions { PropertyNameCaseInsensitive = true },
                ct)
            .ConfigureAwait(false);
        return Map(dto!);
    }

    public async Task SelectAsync(Guid characterId, CancellationToken ct = default)
    {
        using var req = Authorized(HttpMethod.Post, $"/api/v1/characters/{characterId}/select");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        res.EnsureSuccessStatusCode();
    }

    private HttpRequestMessage Authorized(HttpMethod method, string path)
    {
        var req = new HttpRequestMessage(method, path);
        if (!string.IsNullOrEmpty(_auth.AccessToken))
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _auth.AccessToken);
        return req;
    }

    private static CharacterSummary Map(CharacterDto dto) => new()
    {
        Id = Guid.Parse(dto.Id),
        SlotNumber = dto.SlotNumber,
        Name = dto.Name,
        Status = dto.Status,
        LastPlayedAt = dto.LastPlayedAt
    };

    private sealed class CharacterDto
    {
        public string Id { get; set; } = string.Empty;
        public int SlotNumber { get; set; }
        public string Name { get; set; } = string.Empty;
        public string Status { get; set; } = string.Empty;
        public DateTimeOffset? LastPlayedAt { get; set; }
    }
}
