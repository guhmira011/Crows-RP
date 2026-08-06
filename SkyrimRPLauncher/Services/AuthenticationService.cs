using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class AuthenticationService : IAuthenticationService
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true
    };

    private readonly HttpClient _http;
    private readonly ISecureTokenStorageService _tokenStorage;
    private readonly ILoggingService _logger;

    private string? _accessToken;
    private AuthenticatedAccount? _account;

    public AuthenticationService(
        IHttpClientFactory httpClientFactory,
        ISecureTokenStorageService tokenStorage,
        ILoggingService logger)
    {
        _http = httpClientFactory.CreateClient("SkyrimRpApi");
        _tokenStorage = tokenStorage;
        _logger = logger;
    }

    public bool IsAuthenticated => !string.IsNullOrEmpty(_accessToken) && _account is not null;
    public AuthenticatedAccount? Account => _account;
    public string? AccessToken => _accessToken;

    public async Task<(bool Ok, string? Error)> RegisterAsync(string username, string email, string password, CancellationToken ct = default)
    {
        var payload = JsonSerializer.Serialize(new { username, email, password });
        using var content = new StringContent(payload, Encoding.UTF8, "application/json");
        var response = await _http.PostAsync("/api/v1/auth/register", content, ct).ConfigureAwait(false);
        if (response.IsSuccessStatusCode)
            return (true, null);
        return (false, await ReadErrorAsync(response, ct).ConfigureAwait(false));
    }

    public async Task<(bool Ok, string? Error)> LoginAsync(string login, string password, bool rememberMe, CancellationToken ct = default)
    {
        var payload = JsonSerializer.Serialize(new { login, password });
        using var content = new StringContent(payload, Encoding.UTF8, "application/json");
        var response = await _http.PostAsync("/api/v1/auth/login", content, ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode)
            return (false, await ReadErrorAsync(response, ct).ConfigureAwait(false));

        var doc = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
        using var json = JsonDocument.Parse(doc);
        _accessToken = json.RootElement.GetProperty("accessToken").GetString();
        var refresh = json.RootElement.GetProperty("refreshToken").GetString() ?? string.Empty;
        var account = json.RootElement.GetProperty("account");
        _account = new AuthenticatedAccount
        {
            Id = Guid.Parse(account.GetProperty("id").GetString()!),
            Username = account.GetProperty("username").GetString() ?? string.Empty
        };

        if (rememberMe)
            _tokenStorage.SaveRefreshToken(refresh);
        else
            _tokenStorage.ClearRefreshToken();

        _logger.Info($"Login OK user={_account.Username}");
        return (true, null);
    }

    public async Task<bool> TryRestoreSessionAsync(CancellationToken ct = default)
    {
        var refresh = _tokenStorage.LoadRefreshToken();
        if (string.IsNullOrEmpty(refresh))
            return false;

        var payload = JsonSerializer.Serialize(new { refreshToken = refresh });
        using var content = new StringContent(payload, Encoding.UTF8, "application/json");
        var response = await _http.PostAsync("/api/v1/auth/refresh", content, ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode)
        {
            _tokenStorage.ClearRefreshToken();
            return false;
        }

        var doc = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
        using var json = JsonDocument.Parse(doc);
        _accessToken = json.RootElement.GetProperty("accessToken").GetString();
        var newRefresh = json.RootElement.GetProperty("refreshToken").GetString() ?? string.Empty;
        _tokenStorage.SaveRefreshToken(newRefresh);
        var account = json.RootElement.GetProperty("account");
        _account = new AuthenticatedAccount
        {
            Id = Guid.Parse(account.GetProperty("id").GetString()!),
            Username = account.GetProperty("username").GetString() ?? string.Empty
        };
        return true;
    }

    public async Task<AuthenticatedAccount?> FetchProfileAsync(CancellationToken ct = default)
    {
        if (string.IsNullOrEmpty(_accessToken))
            return null;

        using var req = Authorized(HttpMethod.Get, "/api/v1/auth/me");
        using var response = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode)
            return _account;

        var doc = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
        using var json = JsonDocument.Parse(doc);
        var root = json.RootElement;
        _account = ParseMe(root);
        return _account;
    }

    private static AuthenticatedAccount ParseMe(JsonElement root)
    {
        // Novo formato: { account, roles, permissions }
        if (root.TryGetProperty("account", out var accountEl))
        {
            var roles = ReadStringArray(root, "roles");
            var perms = ReadStringArray(root, "permissions");
            return new AuthenticatedAccount
            {
                Id = Guid.Parse(accountEl.GetProperty("id").GetString()!),
                Username = accountEl.GetProperty("username").GetString() ?? string.Empty,
                Status = accountEl.TryGetProperty("status", out var st) ? st.GetString() ?? "active" : "active",
                CreatedAt = accountEl.TryGetProperty("createdAt", out var ca) && ca.ValueKind != JsonValueKind.Null
                    ? ca.GetDateTimeOffset()
                    : null,
                Roles = roles,
                Permissions = perms
            };
        }

        // Legado
        return new AuthenticatedAccount
        {
            Id = Guid.Parse(root.GetProperty("id").GetString()!),
            Username = root.GetProperty("username").GetString() ?? string.Empty,
            Status = root.TryGetProperty("status", out var st2) ? st2.GetString() ?? "active" : "active",
            CreatedAt = root.TryGetProperty("createdAt", out var ca2) && ca2.ValueKind != JsonValueKind.Null
                ? ca2.GetDateTimeOffset()
                : null
        };
    }

    private static IReadOnlyList<string> ReadStringArray(JsonElement root, string name)
    {
        if (!root.TryGetProperty(name, out var arr) || arr.ValueKind != JsonValueKind.Array)
            return Array.Empty<string>();
        var list = new List<string>();
        foreach (var item in arr.EnumerateArray())
        {
            var s = item.GetString();
            if (!string.IsNullOrWhiteSpace(s))
                list.Add(s);
        }
        return list;
    }

    public async Task LogoutAsync(CancellationToken ct = default)
    {
        var refresh = _tokenStorage.LoadRefreshToken();
        if (!string.IsNullOrEmpty(refresh))
        {
            var payload = JsonSerializer.Serialize(new { refreshToken = refresh });
            using var content = new StringContent(payload, Encoding.UTF8, "application/json");
            try
            {
                await _http.PostAsync("/api/v1/auth/logout", content, ct).ConfigureAwait(false);
            }
            catch (Exception ex)
            {
                _logger.Warning($"Logout remoto falhou: {ex.Message}");
            }
        }

        _accessToken = null;
        _account = null;
        _tokenStorage.ClearRefreshToken();
    }

    public HttpRequestMessage Authorized(HttpMethod method, string path)
    {
        var req = new HttpRequestMessage(method, path);
        if (!string.IsNullOrEmpty(_accessToken))
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _accessToken);
        return req;
    }

    private static async Task<string> ReadErrorAsync(HttpResponseMessage response, CancellationToken ct)
    {
        try
        {
            var body = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
            using var json = JsonDocument.Parse(body);
            if (json.RootElement.TryGetProperty("error", out var err) &&
                err.TryGetProperty("message", out var msg))
            {
                var text = msg.GetString();
                if (!string.IsNullOrWhiteSpace(text))
                    return text;
            }

            // FastAPI validation padrão: { "detail": [ { "loc": [...], "msg": "..." } ] }
            if (json.RootElement.TryGetProperty("detail", out var detail))
            {
                if (detail.ValueKind == JsonValueKind.String)
                {
                    var text = detail.GetString();
                    if (!string.IsNullOrWhiteSpace(text))
                        return text!;
                }

                if (detail.ValueKind == JsonValueKind.Array)
                {
                    var parts = new List<string>();
                    foreach (var item in detail.EnumerateArray())
                    {
                        var field = "campo";
                        if (item.TryGetProperty("loc", out var loc) && loc.ValueKind == JsonValueKind.Array)
                        {
                            foreach (var part in loc.EnumerateArray())
                            {
                                if (part.ValueKind == JsonValueKind.String &&
                                    !string.Equals(part.GetString(), "body", StringComparison.Ordinal))
                                    field = part.GetString() ?? field;
                            }
                        }

                        var itemMsg = item.TryGetProperty("msg", out var m) ? m.GetString() ?? "inválido" : "inválido";
                        if (string.Equals(field, "password", StringComparison.OrdinalIgnoreCase) &&
                            itemMsg.Contains("at least", StringComparison.OrdinalIgnoreCase))
                            parts.Add("Senha deve ter no mínimo 8 caracteres.");
                        else if (string.Equals(field, "email", StringComparison.OrdinalIgnoreCase))
                            parts.Add("Informe um email válido.");
                        else if (string.Equals(field, "username", StringComparison.OrdinalIgnoreCase) &&
                                 itemMsg.Contains("at least", StringComparison.OrdinalIgnoreCase))
                            parts.Add("Username deve ter no mínimo 3 caracteres.");
                        else
                            parts.Add($"{field}: {itemMsg}");
                    }

                    if (parts.Count > 0)
                        return string.Join(" ", parts);
                }
            }
        }
        catch
        {
            // ignore
        }

        return response.StatusCode switch
        {
            System.Net.HttpStatusCode.Conflict => "Username ou email já em uso.",
            System.Net.HttpStatusCode.UnprocessableEntity => "Dados inválidos. Senha ≥ 8 caracteres e email válido.",
            _ => "Falha de autenticação."
        };
    }
}
