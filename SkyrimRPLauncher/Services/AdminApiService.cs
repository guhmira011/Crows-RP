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

    Task<(IReadOnlyList<InventorySearchCharacterRow> Items, string? Error)> SearchInventoryCharactersAsync(
        string query, int limit = 20, CancellationToken ct = default);

    Task<(CharacterInventoryView? Inventory, string? Error)> GetCharacterInventoryAsync(
        Guid characterId, string? query = null, int limit = 200, int offset = 0, bool forceRefresh = false, CancellationToken ct = default);

    Task<(InventoryMutationResult? Result, string? Error)> GrantInventoryItemAsync(
        Guid characterId, int baseId, int quantity, string reason, string idempotencyKey,
        string? pluginName = null, string? editorId = null, CancellationToken ct = default);

    Task<(InventoryMutationResult? Result, string? Error)> RemoveInventoryItemAsync(
        Guid characterId, int baseId, int quantity, string reason, string idempotencyKey, CancellationToken ct = default);

    Task<(IReadOnlyList<InventoryHistoryRow> Items, int Total, string? Error)> GetInventoryHistoryAsync(
        Guid characterId, int limit = 50, int offset = 0, CancellationToken ct = default);

    Task<(IReadOnlyList<InventoryAuditEventRow> Events, string? Error)> GetInventoryTransactionAuditAsync(
        Guid transactionId, CancellationToken ct = default);

    Task<(IReadOnlyList<InventoryCommandRow> Items, string? Error)> ListInventoryCommandsAsync(
        Guid characterId, string? status = null, CancellationToken ct = default);

    Task<(bool Ok, string? Error)> CancelInventoryCommandAsync(
        Guid characterId, Guid commandId, string reason, CancellationToken ct = default);

    Task<(InventoryReconciliationView? Report, string? Error)> ReconcileCharacterInventoryAsync(
        Guid characterId, bool forceLiveRead = true, CancellationToken ct = default);

    Task<(InventoryReconciliationView? Report, string? Error)> ResolveInventoryReconciliationAsync(
        Guid reconciliationId, string resolution, string reason, string idempotencyKey,
        Guid? transactionId = null, Guid? commandId = null, CancellationToken ct = default);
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

    private static int? ReadInt32(JsonElement el, string name)
    {
        if (!el.TryGetProperty(name, out var p) || p.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined)
            return null;
        if (p.ValueKind == JsonValueKind.Number && p.TryGetInt32(out var i32))
            return i32;
        if (p.ValueKind == JsonValueKind.String && int.TryParse(p.GetString(), out var parsed))
            return parsed;
        return null;
    }

    private static long? ReadInt64(JsonElement el, string name)
    {
        if (!el.TryGetProperty(name, out var p) || p.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined)
            return null;
        if (p.ValueKind == JsonValueKind.Number && p.TryGetInt64(out var i64))
            return i64;
        if (p.ValueKind == JsonValueKind.String && long.TryParse(p.GetString(), out var parsed))
            return parsed;
        return null;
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
        // Unificado com a aba Inventário — mesmo endpoint / Inventory Service.
        var key = InventoryUiHelpers.NewIdempotencyKey(Guid.Empty, characterId, "grant");
        var (result, error) = await GrantInventoryItemAsync(
            characterId,
            baseId,
            count,
            string.IsNullOrWhiteSpace(reason) ? "Entrega administrativa" : reason.Trim(),
            key,
            ct: ct).ConfigureAwait(false);
        if (error is not null || result is null)
            return (false, null, error ?? "Falha ao dar item.");
        if (result.Status is "FAILED" or "REQUIRES_RECONCILIATION")
            return (false, null, $"{InventoryUiHelpers.StatusLabel(result.Status)} · {InventoryUiHelpers.MapError(result.ErrorCode)}");
        return (true, $"{InventoryUiHelpers.StatusLabel(result.Status)} · tx {result.TransactionId}", null);
    }

    private static string? ReadApiError(string bodyText, HttpResponseMessage res, string fallback)
    {
        try
        {
            using var errDoc = JsonDocument.Parse(bodyText);
            if (errDoc.RootElement.TryGetProperty("error", out var err))
            {
                var code = err.TryGetProperty("code", out var c) ? c.GetString() : null;
                var msg = err.TryGetProperty("message", out var m) ? m.GetString() : null;
                var mapped = InventoryUiHelpers.MapError(code ?? msg);
                if (!string.IsNullOrWhiteSpace(mapped) && mapped != "Falha na operação de inventário.")
                    return mapped;
                if (!string.IsNullOrWhiteSpace(msg))
                    return InventoryUiHelpers.MapError(msg);
            }
        }
        catch (JsonException)
        {
        }

        return ForbiddenOrFail(res, fallback);
    }

    private static InventoryMutationResult ParseMutation(JsonElement root) => new()
    {
        TransactionId = Guid.Parse(root.GetProperty("transactionId").GetString()!),
        Status = root.TryGetProperty("status", out var st) ? st.GetString() ?? "" : "",
        CharacterOnline = root.TryGetProperty("characterOnline", out var on) && on.ValueKind == JsonValueKind.True,
        CommandId = ReadGuid(root, "commandId"),
        CommandStatus = root.TryGetProperty("commandStatus", out var cs) ? cs.GetString() : null,
        CorrelationId = root.TryGetProperty("correlationId", out var corr) ? corr.GetString() : null,
        IdempotentReplay = root.TryGetProperty("idempotentReplay", out var ir) && ir.ValueKind == JsonValueKind.True,
        ErrorCode = root.TryGetProperty("errorCode", out var ec) ? ec.GetString() : null,
        ErrorMessage = root.TryGetProperty("errorMessage", out var em) ? em.GetString() : null,
        Note = root.TryGetProperty("note", out var note) ? note.GetString() : null,
        PreviousQuantity = root.TryGetProperty("result", out var result) && result.TryGetProperty("previousQuantity", out var pq) && pq.ValueKind != JsonValueKind.Null ? pq.GetInt32() : null,
        CurrentQuantity = root.TryGetProperty("result", out var result2) && result2.TryGetProperty("currentQuantity", out var cq) && cq.ValueKind != JsonValueKind.Null ? cq.GetInt32() : null,
        BaseId = root.TryGetProperty("result", out var result3) && result3.TryGetProperty("baseId", out var bid) && bid.ValueKind != JsonValueKind.Null ? bid.GetInt32() : null,
    };

    public async Task<(IReadOnlyList<InventorySearchCharacterRow> Items, string? Error)> SearchInventoryCharactersAsync(
        string query, int limit = 20, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(query))
            return (Array.Empty<InventorySearchCharacterRow>(), null);
        using var req = Auth(HttpMethod.Get,
            $"/api/v1/admin/characters/search?q={Uri.EscapeDataString(query.Trim())}&limit={limit}");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
            return (Array.Empty<InventorySearchCharacterRow>(), ForbiddenOrFail(res, "Falha na busca de personagens."));

        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var items = new List<InventorySearchCharacterRow>();
        if (doc.RootElement.TryGetProperty("items", out var arr))
        {
            foreach (var el in arr.EnumerateArray())
            {
                var characterId = ReadGuid(el, "characterId");
                var accountId = ReadGuid(el, "accountId");
                if (characterId is null || accountId is null)
                    continue;
                items.Add(new InventorySearchCharacterRow
                {
                    CharacterId = characterId.Value,
                    CharacterName = el.TryGetProperty("characterName", out var n) ? n.GetString() ?? "" : "",
                    AccountId = accountId.Value,
                    AccountName = el.TryGetProperty("accountName", out var an) ? an.GetString() ?? "" : "",
                    ProfileId = ReadInt32(el, "profileId"),
                    Online = el.TryGetProperty("online", out var on) && on.ValueKind == JsonValueKind.True,
                    // SkyMP actorIds costumam ser > Int32.MaxValue (ex.: 0xff000000).
                    ActorId = ReadInt64(el, "actorId"),
                    LastSeenAt = ReadDto(el, "lastSeenAt"),
                });
            }
        }

        return (items, null);
    }

    public async Task<(CharacterInventoryView? Inventory, string? Error)> GetCharacterInventoryAsync(
        Guid characterId, string? query = null, int limit = 200, int offset = 0, bool forceRefresh = false, CancellationToken ct = default)
    {
        var q = string.IsNullOrWhiteSpace(query) ? "" : $"&q={Uri.EscapeDataString(query.Trim())}";
        using var req = Auth(HttpMethod.Get,
            $"/api/v1/admin/characters/{characterId}/inventory?limit={limit}&offset={offset}&forceRefresh={(forceRefresh ? "true" : "false")}{q}");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
        {
            var body = await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
            return (null, ReadApiError(body, res, "Falha ao carregar inventário."));
        }

        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var root = doc.RootElement;
        var items = new List<InventoryItemRow>();
        if (root.TryGetProperty("items", out var arr))
        {
            foreach (var el in arr.EnumerateArray())
            {
                items.Add(new InventoryItemRow
                {
                    BaseId = el.TryGetProperty("baseId", out var bid) ? bid.GetInt32() : 0,
                    FormIdHex = el.TryGetProperty("formIdHex", out var hex) ? hex.GetString() ?? "" : "",
                    DisplayName = el.TryGetProperty("displayName", out var dn) ? dn.GetString() ?? "" : "",
                    PluginName = el.TryGetProperty("pluginName", out var pn) ? pn.GetString() : null,
                    EditorId = el.TryGetProperty("editorId", out var ed) ? ed.GetString() : null,
                    Quantity = el.TryGetProperty("quantity", out var qty) ? qty.GetInt32() : 0,
                    Worn = el.TryGetProperty("worn", out var w) && w.ValueKind == JsonValueKind.True,
                    WornLeft = el.TryGetProperty("wornLeft", out var wl) && wl.ValueKind == JsonValueKind.True,
                    Equipped = el.TryGetProperty("equipped", out var eq) && eq.ValueKind == JsonValueKind.True,
                    Health = el.TryGetProperty("health", out var h) && h.ValueKind is JsonValueKind.Number ? h.GetDouble() : null,
                    EnchantmentId = el.TryGetProperty("enchantmentId", out var eid) && eid.ValueKind == JsonValueKind.Number ? eid.GetInt32() : null,
                    Unknown = el.TryGetProperty("unknown", out var unk) && unk.ValueKind == JsonValueKind.True,
                    ItemType = el.TryGetProperty("itemType", out var it) ? it.GetString() : null,
                });
            }
        }

        return (new CharacterInventoryView
        {
            CharacterId = Guid.Parse(root.GetProperty("characterId").GetString()!),
            CharacterName = root.TryGetProperty("characterName", out var cn) ? cn.GetString() : null,
            AccountId = ReadGuid(root, "accountId"),
            ProfileId = root.TryGetProperty("profileId", out var pid) && pid.ValueKind != JsonValueKind.Null ? pid.GetInt32() : null,
            Online = root.TryGetProperty("online", out var on) && on.ValueKind == JsonValueKind.True,
            Revision = root.TryGetProperty("revision", out var rev) ? rev.GetInt32() : 0,
            Source = root.TryGetProperty("source", out var src) ? src.GetString() ?? "" : "",
            SourceApi = root.TryGetProperty("sourceApi", out var sa) ? sa.GetString() : null,
            CapturedAt = ReadDto(root, "capturedAt"),
            IsStale = root.TryGetProperty("isStale", out var stale) && stale.ValueKind == JsonValueKind.True,
            NeverSynced = root.TryGetProperty("neverSynced", out var ns) && ns.ValueKind == JsonValueKind.True,
            TotalEntries = root.TryGetProperty("totalEntries", out var te) && te.ValueKind == JsonValueKind.Number
                ? te.GetInt32()
                : items.Count,
            PendingCommands = root.TryGetProperty("pendingCommands", out var pc) ? pc.GetInt32() : 0,
            RequiresReconciliation = root.TryGetProperty("requiresReconciliation", out var rr) && rr.ValueKind == JsonValueKind.True,
            Note = root.TryGetProperty("note", out var note) ? note.GetString() : null,
            Items = items,
        }, null);
    }

    public async Task<(InventoryMutationResult? Result, string? Error)> GrantInventoryItemAsync(
        Guid characterId, int baseId, int quantity, string reason, string idempotencyKey,
        string? pluginName = null, string? editorId = null, CancellationToken ct = default)
    {
        var payload = JsonSerializer.Serialize(new
        {
            item = new { baseId, pluginName, editorId },
            quantity,
            reason,
            idempotencyKey
        });
        using var req = Auth(HttpMethod.Post, $"/api/v1/admin/characters/{characterId}/inventory/items");
        req.Content = new StringContent(payload, Encoding.UTF8, "application/json");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        var body = await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
            return (null, ReadApiError(body, res, "Falha ao adicionar item."));
        using var doc = JsonDocument.Parse(body);
        return (ParseMutation(doc.RootElement), null);
    }

    public async Task<(InventoryMutationResult? Result, string? Error)> RemoveInventoryItemAsync(
        Guid characterId, int baseId, int quantity, string reason, string idempotencyKey, CancellationToken ct = default)
    {
        var payload = JsonSerializer.Serialize(new
        {
            item = new { baseId },
            quantity,
            reason,
            idempotencyKey
        });
        using var req = Auth(HttpMethod.Delete, $"/api/v1/admin/characters/{characterId}/inventory/items");
        req.Content = new StringContent(payload, Encoding.UTF8, "application/json");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        var body = await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
            return (null, ReadApiError(body, res, "Falha ao remover item."));
        using var doc = JsonDocument.Parse(body);
        return (ParseMutation(doc.RootElement), null);
    }

    public async Task<(IReadOnlyList<InventoryHistoryRow> Items, int Total, string? Error)> GetInventoryHistoryAsync(
        Guid characterId, int limit = 50, int offset = 0, CancellationToken ct = default)
    {
        using var req = Auth(HttpMethod.Get,
            $"/api/v1/admin/characters/{characterId}/inventory/history?limit={limit}&offset={offset}");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
            return (Array.Empty<InventoryHistoryRow>(), 0, ForbiddenOrFail(res, "Falha ao carregar histórico."));

        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var root = doc.RootElement;
        var total = root.TryGetProperty("total", out var t) ? t.GetInt32() : 0;
        var items = new List<InventoryHistoryRow>();
        if (root.TryGetProperty("items", out var arr))
        {
            foreach (var el in arr.EnumerateArray())
            {
                var item = el.TryGetProperty("item", out var it) ? it : default;
                var createdBy = el.TryGetProperty("createdBy", out var cb) ? cb : default;
                items.Add(new InventoryHistoryRow
                {
                    TransactionId = Guid.Parse(el.GetProperty("transactionId").GetString()!),
                    Operation = el.TryGetProperty("operation", out var op) ? op.GetString() ?? "" : "",
                    Status = el.TryGetProperty("status", out var st) ? st.GetString() ?? "" : "",
                    ItemDisplay = item.ValueKind == JsonValueKind.Object && item.TryGetProperty("displayName", out var dn)
                        ? dn.GetString() ?? ""
                        : "",
                    BaseId = item.ValueKind == JsonValueKind.Object && item.TryGetProperty("baseId", out var bid) && bid.ValueKind == JsonValueKind.Number
                        ? bid.GetInt32()
                        : null,
                    RequestedQuantity = el.TryGetProperty("requestedQuantity", out var rq) && rq.ValueKind == JsonValueKind.Number ? rq.GetInt32() : null,
                    BeforeQuantity = el.TryGetProperty("beforeQuantity", out var bq) && bq.ValueKind == JsonValueKind.Number ? bq.GetInt32() : null,
                    AfterQuantity = el.TryGetProperty("afterQuantity", out var aq) && aq.ValueKind == JsonValueKind.Number ? aq.GetInt32() : null,
                    Reason = el.TryGetProperty("reason", out var reason) ? reason.GetString() : null,
                    CreatedByDisplay = createdBy.ValueKind == JsonValueKind.Object && createdBy.TryGetProperty("displayName", out var cbn)
                        ? cbn.GetString() ?? ""
                        : "",
                    CreatedAt = ReadDto(el, "createdAt"),
                    AppliedAt = ReadDto(el, "appliedAt"),
                    CorrelationId = el.TryGetProperty("correlationId", out var corr) ? corr.GetString() : null,
                    ErrorCode = el.TryGetProperty("errorCode", out var ec) ? ec.GetString() : null,
                    ErrorMessage = el.TryGetProperty("errorMessage", out var em) ? em.GetString() : null,
                });
            }
        }

        return (items, total, null);
    }

    public async Task<(IReadOnlyList<InventoryAuditEventRow> Events, string? Error)> GetInventoryTransactionAuditAsync(
        Guid transactionId, CancellationToken ct = default)
    {
        using var req = Auth(HttpMethod.Get, $"/api/v1/admin/inventory/transactions/{transactionId}/audit");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
            return (Array.Empty<InventoryAuditEventRow>(), ForbiddenOrFail(res, "Falha ao carregar auditoria."));

        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var events = new List<InventoryAuditEventRow>();
        if (doc.RootElement.TryGetProperty("events", out var arr))
        {
            foreach (var el in arr.EnumerateArray())
            {
                events.Add(new InventoryAuditEventRow
                {
                    Event = el.TryGetProperty("event", out var ev) ? ev.GetString() ?? "" : "",
                    Action = el.TryGetProperty("action", out var ac) ? ac.GetString() ?? "" : "",
                    Status = el.TryGetProperty("status", out var st) ? st.GetString() : null,
                    At = ReadDto(el, "at"),
                    PreviousQuantity = el.TryGetProperty("previousQuantity", out var pq) && pq.ValueKind == JsonValueKind.Number ? pq.GetInt32() : null,
                    CurrentQuantity = el.TryGetProperty("currentQuantity", out var cq) && cq.ValueKind == JsonValueKind.Number ? cq.GetInt32() : null,
                    ErrorCode = el.TryGetProperty("errorCode", out var ec) ? ec.GetString() : null,
                    ErrorMessage = el.TryGetProperty("errorMessage", out var em) ? em.GetString() : null,
                });
            }
        }

        return (events, null);
    }

    public async Task<(IReadOnlyList<InventoryCommandRow> Items, string? Error)> ListInventoryCommandsAsync(
        Guid characterId, string? status = null, CancellationToken ct = default)
    {
        var q = string.IsNullOrWhiteSpace(status) ? "" : $"?status={Uri.EscapeDataString(status.Trim())}";
        using var req = Auth(HttpMethod.Get, $"/api/v1/admin/characters/{characterId}/inventory/commands{q}");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
            return (Array.Empty<InventoryCommandRow>(), ForbiddenOrFail(res, "Falha ao listar comandos."));

        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var items = new List<InventoryCommandRow>();
        var root = doc.RootElement;
        var arr = root.ValueKind == JsonValueKind.Array
            ? root
            : root.TryGetProperty("items", out var nested) ? nested : default;
        if (arr.ValueKind == JsonValueKind.Array)
        {
            foreach (var el in arr.EnumerateArray())
            {
                var item = el.TryGetProperty("item", out var it) ? it : default;
                items.Add(new InventoryCommandRow
                {
                    CommandId = ReadGuid(el, "commandId") ?? ReadGuid(el, "id") ?? Guid.Empty,
                    TransactionId = ReadGuid(el, "transactionId"),
                    Operation = el.TryGetProperty("operation", out var op) ? op.GetString() ?? "" : "",
                    Status = el.TryGetProperty("status", out var st) ? st.GetString() ?? "" : "",
                    ItemDisplay = item.ValueKind == JsonValueKind.Object && item.TryGetProperty("displayName", out var dn)
                        ? dn.GetString() ?? ""
                        : "",
                    Quantity = el.TryGetProperty("quantity", out var qty) && qty.ValueKind == JsonValueKind.Number ? qty.GetInt32() : 0,
                    Attempts = el.TryGetProperty("attempts", out var at) ? at.GetInt32() : 0,
                    MaxAttempts = el.TryGetProperty("maxAttempts", out var ma) ? ma.GetInt32() : 0,
                    NextAttemptAt = ReadDto(el, "nextAttemptAt"),
                    LastErrorCode = el.TryGetProperty("lastErrorCode", out var lec) ? lec.GetString() : null,
                    CreatedAt = ReadDto(el, "createdAt"),
                    CanCancel = el.TryGetProperty("canCancel", out var cc) && cc.ValueKind == JsonValueKind.True,
                });
            }
        }

        return (items, null);
    }

    public async Task<(bool Ok, string? Error)> CancelInventoryCommandAsync(
        Guid characterId, Guid commandId, string reason, CancellationToken ct = default)
    {
        var payload = JsonSerializer.Serialize(new { reason });
        using var req = Auth(HttpMethod.Post, $"/api/v1/admin/characters/{characterId}/inventory/commands/{commandId}/cancel");
        req.Content = new StringContent(payload, Encoding.UTF8, "application/json");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        if (res.IsSuccessStatusCode) return (true, null);
        var body = await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
        return (false, ReadApiError(body, res, "Falha ao cancelar comando."));
    }

    public async Task<(InventoryReconciliationView? Report, string? Error)> ReconcileCharacterInventoryAsync(
        Guid characterId, bool forceLiveRead = true, CancellationToken ct = default)
    {
        var payload = JsonSerializer.Serialize(new { forceLiveRead });
        using var req = Auth(HttpMethod.Post, $"/api/v1/admin/characters/{characterId}/inventory/reconcile");
        req.Content = new StringContent(payload, Encoding.UTF8, "application/json");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        var body = await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
            return (null, ReadApiError(body, res, "Falha ao reconciliar inventário."));
        return (ParseReconciliation(JsonDocument.Parse(body).RootElement), null);
    }

    public async Task<(InventoryReconciliationView? Report, string? Error)> ResolveInventoryReconciliationAsync(
        Guid reconciliationId, string resolution, string reason, string idempotencyKey,
        Guid? transactionId = null, Guid? commandId = null, CancellationToken ct = default)
    {
        var payload = JsonSerializer.Serialize(new
        {
            resolution,
            reason,
            idempotencyKey,
            transactionId,
            commandId
        });
        using var req = Auth(HttpMethod.Post, $"/api/v1/admin/inventory/reconciliations/{reconciliationId}/resolve");
        req.Content = new StringContent(payload, Encoding.UTF8, "application/json");
        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        var body = await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode)
            return (null, ReadApiError(body, res, "Falha ao resolver reconciliação."));

        // resolve may return a slim result; re-fetch not always available — map what we can
        using var doc = JsonDocument.Parse(body);
        var root = doc.RootElement;
        if (root.TryGetProperty("reconciliationId", out _))
            return (ParseReconciliation(root), null);

        return (new InventoryReconciliationView
        {
            ReconciliationId = reconciliationId,
            Status = root.TryGetProperty("status", out var st) ? st.GetString() ?? "RESOLVED" : "RESOLVED",
            Severity = "INFO",
            UncertainSummaries = new[] { root.TryGetProperty("message", out var msg) ? msg.GetString() ?? "" : "Resolvido." },
        }, null);
    }

    private static InventoryReconciliationView ParseReconciliation(JsonElement root)
    {
        var summary = new Dictionary<string, int>();
        if (root.TryGetProperty("summary", out var sum) && sum.ValueKind == JsonValueKind.Object)
        {
            foreach (var p in sum.EnumerateObject())
                if (p.Value.ValueKind == JsonValueKind.Number)
                    summary[p.Name] = p.Value.GetInt32();
        }

        var items = new List<InventoryReconciliationItemRow>();
        if (root.TryGetProperty("items", out var arr))
        {
            foreach (var el in arr.EnumerateArray())
            {
                items.Add(new InventoryReconciliationItemRow
                {
                    BaseId = el.TryGetProperty("baseId", out var bid) ? bid.GetInt32() : 0,
                    DivergenceType = el.TryGetProperty("divergenceType", out var dt) ? dt.GetString() ?? "" : "",
                    SnapshotQuantity = el.TryGetProperty("snapshotQuantity", out var sq) && sq.ValueKind == JsonValueKind.Number ? sq.GetInt32() : null,
                    LiveQuantity = el.TryGetProperty("liveQuantity", out var lq) && lq.ValueKind == JsonValueKind.Number ? lq.GetInt32() : null,
                    ExpectedQuantity = el.TryGetProperty("expectedQuantity", out var eq) && eq.ValueKind == JsonValueKind.Number ? eq.GetInt32() : null,
                    Severity = el.TryGetProperty("severity", out var sev) ? sev.GetString() ?? "" : "",
                });
            }
        }

        var uncertain = new List<string>();
        if (root.TryGetProperty("uncertainTransactions", out var uarr) && uarr.ValueKind == JsonValueKind.Array)
        {
            foreach (var el in uarr.EnumerateArray())
            {
                var classification = el.TryGetProperty("classification", out var cl) ? cl.GetString() : null;
                var tx = el.TryGetProperty("transactionId", out var tid) ? tid.GetString() : null;
                uncertain.Add(classification switch
                {
                    "OPERATION_WAS_APPLIED" => $"Transação {tx}: a alteração parece ter sido aplicada.",
                    "OPERATION_WAS_NOT_APPLIED" => $"Transação {tx}: a alteração parece NÃO ter sido aplicada.",
                    "STATE_CHANGED_AFTER_OPERATION" => $"Transação {tx}: o estado mudou depois da operação.",
                    "INCONCLUSIVE" => $"Transação {tx}: o servidor não conseguiu confirmar se esta alteração foi aplicada.",
                    _ => $"Transação {tx}: {classification ?? "incerta"}"
                });
            }
        }

        return new InventoryReconciliationView
        {
            ReconciliationId = Guid.Parse(root.GetProperty("reconciliationId").GetString()!),
            Status = root.TryGetProperty("status", out var st) ? st.GetString() ?? "" : "",
            Severity = root.TryGetProperty("severity", out var sev2) ? sev2.GetString() ?? "" : "",
            Summary = summary,
            Items = items,
            UncertainSummaries = uncertain,
            LiveSource = root.TryGetProperty("liveSource", out var ls) ? ls.GetString() : null,
            SnapshotRevision = root.TryGetProperty("snapshotRevision", out var sr) && sr.ValueKind == JsonValueKind.Number ? sr.GetInt32() : null,
            LiveRevision = root.TryGetProperty("liveRevision", out var lr) && lr.ValueKind == JsonValueKind.Number ? lr.GetInt32() : null,
            CorrelationId = root.TryGetProperty("correlationId", out var corr) ? corr.GetString() : null,
        };
    }
}
