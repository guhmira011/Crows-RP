using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class AdminUserRow
{
    public Guid Id { get; init; }
    public string Username { get; init; } = string.Empty;
    public string? Email { get; init; }
    public string Status { get; init; } = string.Empty;
    public IReadOnlyList<string> Roles { get; init; } = Array.Empty<string>();
    public string? ActivePunishment { get; init; }
    public int CharacterCount { get; init; }

    public string RolesSummary => Roles.Count == 0 ? "—" : string.Join(", ", Roles);
}

public sealed class AdminAuditRow
{
    public Guid Id { get; init; }
    public string ActionType { get; init; } = string.Empty;
    public string? Reason { get; init; }
    public string Result { get; init; } = string.Empty;
    public DateTimeOffset CreatedAt { get; init; }
}

public sealed class AdminRoleRow
{
    public Guid Id { get; init; }
    public string Code { get; init; } = string.Empty;
    public string Name { get; init; } = string.Empty;
    public int Priority { get; init; }
}

public sealed class AdminCharacterRow
{
    public Guid Id { get; init; }
    public Guid AccountId { get; init; }
    public string Name { get; init; } = string.Empty;
    public string Status { get; init; } = string.Empty;
    public int SlotNumber { get; init; }
    public string? AccountUsername { get; init; }
    public DateTimeOffset? LastPlayedAt { get; init; }

    public string Subtitle =>
        $"{AccountUsername ?? "?"} · slot {SlotNumber} · {Status}";
}

public sealed class AdminSessionRow
{
    public Guid Id { get; init; }
    public string Status { get; init; } = string.Empty;
    public DateTimeOffset CreatedAt { get; init; }
    public DateTimeOffset ExpiresAt { get; init; }
    public DateTimeOffset? LastSeenAt { get; init; }
    public Guid? AccountId { get; init; }
    public string? AccountUsername { get; init; }

    public string Subtitle =>
        $"{Status} · criada {CreatedAt.ToLocalTime():dd/MM HH:mm}" +
        (LastSeenAt.HasValue ? $" · visto {LastSeenAt.Value.ToLocalTime():dd/MM HH:mm}" : "");
}

public sealed class AdminPunishmentRow
{
    public Guid Id { get; init; }
    public Guid AccountId { get; init; }
    public string Type { get; init; } = string.Empty;
    public string Status { get; init; } = string.Empty;
    public string Reason { get; init; } = string.Empty;
    public DateTimeOffset CreatedAt { get; init; }
    public DateTimeOffset? ExpiresAt { get; init; }

    public string Subtitle =>
        $"{Status}" +
        (ExpiresAt.HasValue ? $" · expira {ExpiresAt.Value.ToLocalTime():dd/MM/yyyy HH:mm}" : " · sem expiração");
}

public sealed class AdminReportRow
{
    public Guid Id { get; init; }
    public Guid ReporterAccountId { get; init; }
    public Guid? TargetAccountId { get; init; }
    public string Status { get; init; } = string.Empty;
    public string Reason { get; init; } = string.Empty;
    public string? Details { get; init; }
    public DateTimeOffset CreatedAt { get; init; }
}

public sealed class AdminAccountRoleRow
{
    public Guid Id { get; init; }
    public Guid RoleId { get; init; }
    public string RoleCode { get; init; } = string.Empty;
    public DateTimeOffset CreatedAt { get; init; }
    public DateTimeOffset? RevokedAt { get; init; }

    public bool IsActive => RevokedAt is null;
}

public sealed class AdminItemCatalogRow
{
    public string Id { get; init; } = string.Empty;
    public int BaseId { get; init; }
    public string Name { get; init; } = string.Empty;
    public string Category { get; init; } = string.Empty;

    public string Display => $"{Name}  ·  {Id}  ·  {Category}";
}

public interface IAdminApiService
{
    Task<(IReadOnlyList<AdminUserRow> Items, int Total, string? Error)> SearchUsersAsync(
        string? query, int page, int pageSize, CancellationToken ct = default);

    Task<(IReadOnlyList<AdminCharacterRow> Items, int Total, string? Error)> SearchCharactersAsync(
        string? query, int page, int pageSize, CancellationToken ct = default);

    Task<(IReadOnlyList<AdminCharacterRow> Items, string? Error)> ListUserCharactersAsync(
        Guid accountId, CancellationToken ct = default);

    Task<(IReadOnlyList<AdminSessionRow> Items, string? Error)> ListUserSessionsAsync(
        Guid accountId, CancellationToken ct = default);

    Task<(IReadOnlyList<AdminPunishmentRow> Items, string? Error)> ListUserPunishmentsAsync(
        Guid accountId, CancellationToken ct = default);

    Task<(IReadOnlyList<AdminReportRow> Items, int Total, string? Error)> ListReportsAsync(
        int page, int pageSize, CancellationToken ct = default);

    Task<(IReadOnlyList<AdminAuditRow> Items, string? Error)> ListAuditAsync(
        int page, int pageSize, CancellationToken ct = default);

    Task<(IReadOnlyList<AdminRoleRow> Items, string? Error)> ListRolesAsync(CancellationToken ct = default);

    Task<(IReadOnlyList<AdminAccountRoleRow> Items, string? Error)> ListUserRolesAsync(
        Guid accountId, CancellationToken ct = default);

    Task<(string Summary, bool MaintenanceEnabled, string? Error)> GetServersAsync(CancellationToken ct = default);

    Task<(bool Ok, string? Error)> SoftBanAsync(
        Guid accountId, string reason, DateTimeOffset expiresAt, CancellationToken ct = default);

    Task<(string? ElevationToken, string? Error)> ElevateAsync(string password, CancellationToken ct = default);

    Task<(bool Ok, string? Error)> PermanentBanAsync(
        Guid accountId, string reason, string elevationToken, CancellationToken ct = default);

    Task<(bool Ok, string? Error)> RevokePunishmentAsync(
        Guid punishmentId, string? reason, CancellationToken ct = default);

    Task<(bool Ok, string? Error)> RevokeSessionAsync(Guid sessionId, CancellationToken ct = default);

    Task<(bool Ok, string? Error)> RevokeAllSessionsAsync(Guid accountId, CancellationToken ct = default);

    Task<(bool Ok, string? Error)> DisableCharacterAsync(Guid characterId, CancellationToken ct = default);

    Task<(bool Ok, string? Error)> RestoreCharacterAsync(Guid characterId, CancellationToken ct = default);

    Task<(bool Ok, string? Error)> ResetCharacterPositionAsync(Guid characterId, CancellationToken ct = default);

    Task<(bool Ok, string? Error)> AssignRoleAsync(
        Guid accountId, string roleCode, string? reason, string? elevationToken, CancellationToken ct = default);

    Task<(bool Ok, string? Error)> RevokeRoleAsync(
        Guid accountId, Guid roleAssignmentId, CancellationToken ct = default);

    Task<(bool Ok, string? Error)> CreateReportAsync(
        Guid? targetAccountId, string reason, string? details, CancellationToken ct = default);

    Task<(bool Ok, string? Error)> UpdateReportStatusAsync(
        Guid reportId, string status, CancellationToken ct = default);

    Task<(bool Ok, string? Error)> SetMaintenanceAsync(
        bool enabled, string? message, string elevationToken, CancellationToken ct = default);

    Task<(IReadOnlyList<AdminItemCatalogRow> Items, string? Error)> SearchItemCatalogAsync(
        string? query, int limit = 200, CancellationToken ct = default);

    Task<(bool Ok, string? Note, string? Error)> GiveItemAsync(
        Guid characterId, int baseId, int count, string? reason, CancellationToken ct = default);
}

public sealed class AdminApiService : IAdminApiService
{
    private readonly HttpClient _http;
    private readonly IAuthenticationService _auth;

    public AdminApiService(IHttpClientFactory httpClientFactory, IAuthenticationService auth)
    {
        _http = httpClientFactory.CreateClient("SkyrimRpApi");
        _auth = auth;
    }

    private HttpRequestMessage Auth(HttpMethod method, string path)
    {
        var req = new HttpRequestMessage(method, path);
        if (!string.IsNullOrEmpty(_auth.AccessToken))
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _auth.AccessToken);
        return req;
    }

    private static string? ForbiddenOrFail(HttpResponseMessage res, string fail)
        => res.StatusCode == System.Net.HttpStatusCode.Forbidden
            ? "Sem permissão para esta ação."
            : fail;

    private static DateTimeOffset? ReadDto(JsonElement el, string name)
    {
        if (!el.TryGetProperty(name, out var p) || p.ValueKind == JsonValueKind.Null)
            return null;
        return p.TryGetDateTimeOffset(out var dto) ? dto : null;
    }

    private static Guid? ReadGuid(JsonElement el, string name)
    {
        if (!el.TryGetProperty(name, out var p) || p.ValueKind == JsonValueKind.Null)
            return null;
        var s = p.GetString();
        return Guid.TryParse(s, out var g) ? g : null;
    }

    public async Task<(IReadOnlyList<AdminUserRow> Items, int Total, string? Error)> SearchUsersAsync(
        string? query, int page, int pageSize, CancellationToken ct = default)
    {
        var q = string.IsNullOrWhiteSpace(query) ? "" : $"&q={Uri.EscapeDataString(query.Trim())}";
        using var req = Auth(HttpMethod.Get, $"/api/v1/admin/users?page={page}&pageSize={pageSize}{q}");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
            return (Array.Empty<AdminUserRow>(), 0, ForbiddenOrFail(res, "Falha ao listar usuários."));

        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var root = doc.RootElement;
        var total = root.TryGetProperty("total", out var t) ? t.GetInt32() : 0;
        var items = new List<AdminUserRow>();
        if (root.TryGetProperty("items", out var arr))
        {
            foreach (var el in arr.EnumerateArray())
            {
                var roles = new List<string>();
                if (el.TryGetProperty("roles", out var rArr))
                    foreach (var r in rArr.EnumerateArray())
                        if (r.GetString() is { } rs) roles.Add(rs);

                items.Add(new AdminUserRow
                {
                    Id = Guid.Parse(el.GetProperty("id").GetString()!),
                    Username = el.GetProperty("username").GetString() ?? "",
                    Email = el.TryGetProperty("email", out var em) ? em.GetString() : null,
                    Status = el.GetProperty("status").GetString() ?? "",
                    Roles = roles,
                    ActivePunishment = el.TryGetProperty("activePunishment", out var ap) && ap.ValueKind != JsonValueKind.Null
                        ? ap.GetString()
                        : null,
                    CharacterCount = el.TryGetProperty("characterCount", out var cc) ? cc.GetInt32() : 0
                });
            }
        }

        return (items, total, null);
    }

    public async Task<(IReadOnlyList<AdminCharacterRow> Items, int Total, string? Error)> SearchCharactersAsync(
        string? query, int page, int pageSize, CancellationToken ct = default)
    {
        var q = string.IsNullOrWhiteSpace(query) ? "" : $"&q={Uri.EscapeDataString(query.Trim())}";
        using var req = Auth(HttpMethod.Get, $"/api/v1/admin/characters?page={page}&pageSize={pageSize}{q}");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
            return (Array.Empty<AdminCharacterRow>(), 0, ForbiddenOrFail(res, "Falha ao listar personagens."));

        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var root = doc.RootElement;
        var total = root.TryGetProperty("total", out var t) ? t.GetInt32() : 0;
        var items = new List<AdminCharacterRow>();
        if (root.TryGetProperty("items", out var arr))
        {
            foreach (var el in arr.EnumerateArray())
                items.Add(ParseCharacter(el));
        }

        return (items, total, null);
    }

    public async Task<(IReadOnlyList<AdminCharacterRow> Items, string? Error)> ListUserCharactersAsync(
        Guid accountId, CancellationToken ct = default)
    {
        using var req = Auth(HttpMethod.Get, $"/api/v1/admin/users/{accountId}/characters");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
            return (Array.Empty<AdminCharacterRow>(), ForbiddenOrFail(res, "Falha ao listar personagens."));

        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var items = doc.RootElement.EnumerateArray().Select(ParseCharacter).ToList();
        return (items, null);
    }

    private static AdminCharacterRow ParseCharacter(JsonElement el) => new()
    {
        Id = Guid.Parse(el.GetProperty("id").GetString()!),
        AccountId = Guid.Parse(el.GetProperty("accountId").GetString()!),
        Name = el.GetProperty("name").GetString() ?? "",
        Status = el.GetProperty("status").GetString() ?? "",
        SlotNumber = el.TryGetProperty("slotNumber", out var sn) ? sn.GetInt32() : 0,
        AccountUsername = el.TryGetProperty("accountUsername", out var au) && au.ValueKind != JsonValueKind.Null
            ? au.GetString()
            : null,
        LastPlayedAt = ReadDto(el, "lastPlayedAt")
    };

    public async Task<(IReadOnlyList<AdminSessionRow> Items, string? Error)> ListUserSessionsAsync(
        Guid accountId, CancellationToken ct = default)
    {
        using var req = Auth(HttpMethod.Get, $"/api/v1/admin/users/{accountId}/sessions");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
            return (Array.Empty<AdminSessionRow>(), ForbiddenOrFail(res, "Falha ao listar sessões."));

        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var items = new List<AdminSessionRow>();
        foreach (var el in doc.RootElement.EnumerateArray())
        {
            items.Add(new AdminSessionRow
            {
                Id = Guid.Parse(el.GetProperty("id").GetString()!),
                Status = el.GetProperty("status").GetString() ?? "",
                CreatedAt = ReadDto(el, "createdAt") ?? DateTimeOffset.MinValue,
                ExpiresAt = ReadDto(el, "expiresAt") ?? DateTimeOffset.MinValue,
                LastSeenAt = ReadDto(el, "lastSeenAt"),
                AccountId = ReadGuid(el, "accountId") ?? accountId,
                AccountUsername = el.TryGetProperty("accountUsername", out var au) && au.ValueKind != JsonValueKind.Null
                    ? au.GetString()
                    : null
            });
        }

        return (items, null);
    }

    public async Task<(IReadOnlyList<AdminPunishmentRow> Items, string? Error)> ListUserPunishmentsAsync(
        Guid accountId, CancellationToken ct = default)
    {
        using var req = Auth(HttpMethod.Get, $"/api/v1/admin/users/{accountId}/punishments");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
            return (Array.Empty<AdminPunishmentRow>(), ForbiddenOrFail(res, "Falha ao listar punições."));

        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var items = new List<AdminPunishmentRow>();
        foreach (var el in doc.RootElement.EnumerateArray())
        {
            items.Add(new AdminPunishmentRow
            {
                Id = Guid.Parse(el.GetProperty("id").GetString()!),
                AccountId = Guid.Parse(el.GetProperty("accountId").GetString()!),
                Type = el.GetProperty("type").GetString() ?? "",
                Status = el.GetProperty("status").GetString() ?? "",
                Reason = el.GetProperty("reason").GetString() ?? "",
                CreatedAt = ReadDto(el, "createdAt") ?? DateTimeOffset.MinValue,
                ExpiresAt = ReadDto(el, "expiresAt")
            });
        }

        return (items, null);
    }

    public async Task<(IReadOnlyList<AdminReportRow> Items, int Total, string? Error)> ListReportsAsync(
        int page, int pageSize, CancellationToken ct = default)
    {
        using var req = Auth(HttpMethod.Get, $"/api/v1/admin/reports?page={page}&pageSize={pageSize}");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
            return (Array.Empty<AdminReportRow>(), 0, ForbiddenOrFail(res, "Falha ao listar denúncias."));

        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var root = doc.RootElement;
        var total = root.TryGetProperty("total", out var t) ? t.GetInt32() : 0;
        var items = new List<AdminReportRow>();
        if (root.TryGetProperty("items", out var arr))
        {
            foreach (var el in arr.EnumerateArray())
            {
                items.Add(new AdminReportRow
                {
                    Id = Guid.Parse(el.GetProperty("id").GetString()!),
                    ReporterAccountId = Guid.Parse(el.GetProperty("reporterAccountId").GetString()!),
                    TargetAccountId = ReadGuid(el, "targetAccountId"),
                    Status = el.GetProperty("status").GetString() ?? "",
                    Reason = el.GetProperty("reason").GetString() ?? "",
                    Details = el.TryGetProperty("details", out var d) && d.ValueKind != JsonValueKind.Null
                        ? d.GetString()
                        : null,
                    CreatedAt = ReadDto(el, "createdAt") ?? DateTimeOffset.MinValue
                });
            }
        }

        return (items, total, null);
    }

    public async Task<(IReadOnlyList<AdminAuditRow> Items, string? Error)> ListAuditAsync(
        int page, int pageSize, CancellationToken ct = default)
    {
        using var req = Auth(HttpMethod.Get, $"/api/v1/admin/audit?page={page}&pageSize={pageSize}");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
            return (Array.Empty<AdminAuditRow>(), ForbiddenOrFail(res, "Falha ao carregar auditoria."));

        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var items = new List<AdminAuditRow>();
        if (doc.RootElement.TryGetProperty("items", out var arr))
        {
            foreach (var el in arr.EnumerateArray())
            {
                items.Add(new AdminAuditRow
                {
                    Id = Guid.Parse(el.GetProperty("id").GetString()!),
                    ActionType = el.GetProperty("actionType").GetString() ?? "",
                    Reason = el.TryGetProperty("reason", out var r) && r.ValueKind != JsonValueKind.Null
                        ? r.GetString()
                        : null,
                    Result = el.TryGetProperty("result", out var resEl) ? resEl.GetString() ?? "" : "",
                    CreatedAt = ReadDto(el, "createdAt") ?? DateTimeOffset.MinValue
                });
            }
        }

        return (items, null);
    }

    public async Task<(IReadOnlyList<AdminRoleRow> Items, string? Error)> ListRolesAsync(CancellationToken ct = default)
    {
        using var req = Auth(HttpMethod.Get, "/api/v1/admin/roles");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
            return (Array.Empty<AdminRoleRow>(), ForbiddenOrFail(res, "Falha ao listar roles."));

        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var items = new List<AdminRoleRow>();
        foreach (var el in doc.RootElement.EnumerateArray())
        {
            items.Add(new AdminRoleRow
            {
                Id = Guid.Parse(el.GetProperty("id").GetString()!),
                Code = el.GetProperty("code").GetString() ?? "",
                Name = el.TryGetProperty("name", out var n) ? n.GetString() ?? "" : "",
                Priority = el.TryGetProperty("priority", out var p) ? p.GetInt32() : 0
            });
        }

        return (items, null);
    }

    public async Task<(IReadOnlyList<AdminAccountRoleRow> Items, string? Error)> ListUserRolesAsync(
        Guid accountId, CancellationToken ct = default)
    {
        using var req = Auth(HttpMethod.Get, $"/api/v1/admin/users/{accountId}/roles");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
            return (Array.Empty<AdminAccountRoleRow>(), ForbiddenOrFail(res, "Falha ao listar roles da conta."));

        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var items = new List<AdminAccountRoleRow>();
        foreach (var el in doc.RootElement.EnumerateArray())
        {
            items.Add(new AdminAccountRoleRow
            {
                Id = Guid.Parse(el.GetProperty("id").GetString()!),
                RoleId = Guid.Parse(el.GetProperty("roleId").GetString()!),
                RoleCode = el.GetProperty("roleCode").GetString() ?? "",
                CreatedAt = ReadDto(el, "createdAt") ?? DateTimeOffset.MinValue,
                RevokedAt = ReadDto(el, "revokedAt")
            });
        }

        return (items, null);
    }

    public async Task<(string Summary, bool MaintenanceEnabled, string? Error)> GetServersAsync(
        CancellationToken ct = default)
    {
        using var req = Auth(HttpMethod.Get, "/api/v1/admin/servers");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
            return ("", false, ForbiddenOrFail(res, "Falha ao ler políticas de servidor."));

        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var enabled = false;
        var message = "";
        if (doc.RootElement.TryGetProperty("maintenance", out var m))
        {
            if (m.ValueKind == JsonValueKind.Object)
            {
                enabled = m.TryGetProperty("enabled", out var e) && e.ValueKind == JsonValueKind.True;
                message = m.TryGetProperty("message", out var msg) && msg.ValueKind != JsonValueKind.Null
                    ? msg.GetString() ?? ""
                    : "";
            }
        }

        var summary = enabled
            ? $"Manutenção: ATIVA{(string.IsNullOrWhiteSpace(message) ? "" : $" — {message}")}"
            : "Manutenção: desligada";
        return (summary, enabled, null);
    }

    public async Task<(bool Ok, string? Error)> SoftBanAsync(
        Guid accountId, string reason, DateTimeOffset expiresAt, CancellationToken ct = default)
    {
        var payload = JsonSerializer.Serialize(new
        {
            type = "SOFT_BAN",
            reason,
            expiresAt = expiresAt.UtcDateTime.ToString("o")
        });
        using var req = Auth(HttpMethod.Post, $"/api/v1/admin/users/{accountId}/punishments");
        req.Content = new StringContent(payload, Encoding.UTF8, "application/json");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (res.IsSuccessStatusCode) return (true, null);
        return (false, ForbiddenOrFail(res, "Falha ao aplicar soft ban."));
    }

    public async Task<(string? ElevationToken, string? Error)> ElevateAsync(string password, CancellationToken ct = default)
    {
        var payload = JsonSerializer.Serialize(new { password });
        using var req = Auth(HttpMethod.Post, "/api/v1/admin/elevation");
        req.Content = new StringContent(payload, Encoding.UTF8, "application/json");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
            return (null, "Falha na reautenticação administrativa.");
        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        return (doc.RootElement.GetProperty("elevationToken").GetString(), null);
    }

    public async Task<(bool Ok, string? Error)> PermanentBanAsync(
        Guid accountId, string reason, string elevationToken, CancellationToken ct = default)
    {
        var payload = JsonSerializer.Serialize(new { type = "PERMANENT_BAN", reason });
        using var req = Auth(HttpMethod.Post, $"/api/v1/admin/users/{accountId}/punishments");
        req.Headers.TryAddWithoutValidation("X-Admin-Elevation", elevationToken);
        req.Content = new StringContent(payload, Encoding.UTF8, "application/json");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (res.IsSuccessStatusCode) return (true, null);
        return (false, ForbiddenOrFail(res, "Falha ao aplicar ban permanente."));
    }

    public async Task<(bool Ok, string? Error)> RevokePunishmentAsync(
        Guid punishmentId, string? reason, CancellationToken ct = default)
    {
        var payload = JsonSerializer.Serialize(new { reason });
        using var req = Auth(HttpMethod.Post, $"/api/v1/admin/punishments/{punishmentId}/revoke");
        req.Content = new StringContent(payload, Encoding.UTF8, "application/json");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (res.IsSuccessStatusCode) return (true, null);
        return (false, ForbiddenOrFail(res, "Falha ao revogar punição."));
    }

    public async Task<(bool Ok, string? Error)> RevokeSessionAsync(Guid sessionId, CancellationToken ct = default)
    {
        using var req = Auth(HttpMethod.Post, $"/api/v1/admin/sessions/{sessionId}/revoke");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (res.IsSuccessStatusCode) return (true, null);
        return (false, ForbiddenOrFail(res, "Falha ao revogar sessão."));
    }

    public async Task<(bool Ok, string? Error)> RevokeAllSessionsAsync(Guid accountId, CancellationToken ct = default)
    {
        using var req = Auth(HttpMethod.Post, $"/api/v1/admin/users/{accountId}/sessions/revoke-all");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (res.IsSuccessStatusCode) return (true, null);
        return (false, ForbiddenOrFail(res, "Falha ao revogar sessões."));
    }

    public async Task<(bool Ok, string? Error)> DisableCharacterAsync(Guid characterId, CancellationToken ct = default)
    {
        using var req = Auth(HttpMethod.Post, $"/api/v1/admin/characters/{characterId}/disable");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (res.IsSuccessStatusCode) return (true, null);
        return (false, ForbiddenOrFail(res, "Falha ao desabilitar personagem."));
    }

    public async Task<(bool Ok, string? Error)> RestoreCharacterAsync(Guid characterId, CancellationToken ct = default)
    {
        using var req = Auth(HttpMethod.Post, $"/api/v1/admin/characters/{characterId}/restore");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (res.IsSuccessStatusCode) return (true, null);
        return (false, ForbiddenOrFail(res, "Falha ao restaurar personagem."));
    }

    public async Task<(bool Ok, string? Error)> ResetCharacterPositionAsync(Guid characterId, CancellationToken ct = default)
    {
        using var req = Auth(HttpMethod.Post, $"/api/v1/admin/characters/{characterId}/reset-position");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (res.IsSuccessStatusCode) return (true, null);
        return (false, ForbiddenOrFail(res, "Falha ao resetar posição."));
    }

    public async Task<(bool Ok, string? Error)> AssignRoleAsync(
        Guid accountId, string roleCode, string? reason, string? elevationToken, CancellationToken ct = default)
    {
        var payload = JsonSerializer.Serialize(new { roleCode, reason });
        using var req = Auth(HttpMethod.Post, $"/api/v1/admin/users/{accountId}/roles");
        if (!string.IsNullOrEmpty(elevationToken))
            req.Headers.TryAddWithoutValidation("X-Admin-Elevation", elevationToken);
        req.Content = new StringContent(payload, Encoding.UTF8, "application/json");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (res.IsSuccessStatusCode) return (true, null);
        return (false, ForbiddenOrFail(res, "Falha ao atribuir role."));
    }

    public async Task<(bool Ok, string? Error)> RevokeRoleAsync(
        Guid accountId, Guid roleAssignmentId, CancellationToken ct = default)
    {
        using var req = Auth(HttpMethod.Delete, $"/api/v1/admin/users/{accountId}/roles/{roleAssignmentId}");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (res.IsSuccessStatusCode) return (true, null);
        return (false, ForbiddenOrFail(res, "Falha ao revogar role."));
    }

    public async Task<(bool Ok, string? Error)> CreateReportAsync(
        Guid? targetAccountId, string reason, string? details, CancellationToken ct = default)
    {
        var payload = JsonSerializer.Serialize(new { targetAccountId, reason, details });
        using var req = Auth(HttpMethod.Post, "/api/v1/admin/reports");
        req.Content = new StringContent(payload, Encoding.UTF8, "application/json");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (res.IsSuccessStatusCode) return (true, null);
        return (false, ForbiddenOrFail(res, "Falha ao criar denúncia."));
    }

    public async Task<(bool Ok, string? Error)> UpdateReportStatusAsync(
        Guid reportId, string status, CancellationToken ct = default)
    {
        var payload = JsonSerializer.Serialize(new { status });
        using var req = new HttpRequestMessage(HttpMethod.Patch, $"/api/v1/admin/reports/{reportId}");
        if (!string.IsNullOrEmpty(_auth.AccessToken))
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _auth.AccessToken);
        req.Content = new StringContent(payload, Encoding.UTF8, "application/json");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (res.IsSuccessStatusCode) return (true, null);
        return (false, ForbiddenOrFail(res, "Falha ao atualizar denúncia."));
    }

    public async Task<(bool Ok, string? Error)> SetMaintenanceAsync(
        bool enabled, string? message, string elevationToken, CancellationToken ct = default)
    {
        var payload = JsonSerializer.Serialize(new { enabled, message });
        using var req = Auth(HttpMethod.Post, "/api/v1/admin/servers/maintenance");
        req.Headers.TryAddWithoutValidation("X-Admin-Elevation", elevationToken);
        req.Content = new StringContent(payload, Encoding.UTF8, "application/json");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (res.IsSuccessStatusCode) return (true, null);
        return (false, ForbiddenOrFail(res, "Falha ao alterar manutenção."));
    }

    public async Task<(IReadOnlyList<AdminItemCatalogRow> Items, string? Error)> SearchItemCatalogAsync(
        string? query, int limit = 200, CancellationToken ct = default)
    {
        var q = string.IsNullOrWhiteSpace(query) ? "" : $"&q={Uri.EscapeDataString(query.Trim())}";
        using var req = Auth(HttpMethod.Get, $"/api/v1/admin/inventory/catalog?limit={limit}{q}");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
            return (Array.Empty<AdminItemCatalogRow>(), ForbiddenOrFail(res, "Falha ao carregar catálogo de itens."));

        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var items = new List<AdminItemCatalogRow>();
        foreach (var el in doc.RootElement.EnumerateArray())
        {
            items.Add(new AdminItemCatalogRow
            {
                Id = el.TryGetProperty("id", out var id) ? id.GetString() ?? "" : "",
                BaseId = el.TryGetProperty("baseId", out var bid) ? bid.GetInt32() : 0,
                Name = el.TryGetProperty("name", out var n) ? n.GetString() ?? "" : "",
                Category = el.TryGetProperty("category", out var c) ? c.GetString() ?? "" : "",
            });
        }

        return (items, null);
    }

    public async Task<(bool Ok, string? Note, string? Error)> GiveItemAsync(
        Guid characterId, int baseId, int count, string? reason, CancellationToken ct = default)
    {
        var payload = JsonSerializer.Serialize(new { characterId, baseId, count, reason });
        using var req = Auth(HttpMethod.Post, "/api/v1/admin/inventory/give");
        req.Content = new StringContent(payload, Encoding.UTF8, "application/json");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
        {
            var bodyText = await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
            try
            {
                using var errDoc = JsonDocument.Parse(bodyText);
                if (errDoc.RootElement.TryGetProperty("error", out var err) &&
                    err.TryGetProperty("message", out var msg) &&
                    msg.GetString() is { Length: > 0 } m)
                    return (false, null, m);
            }
            catch (JsonException)
            {
                // ignore parse errors
            }

            return (false, null, ForbiddenOrFail(res, "Falha ao enfileirar entrega de item."));
        }
        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var note = doc.RootElement.TryGetProperty("note", out var n) ? n.GetString() : null;
        return (true, note, null);
    }
}
