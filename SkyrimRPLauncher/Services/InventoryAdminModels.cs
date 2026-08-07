using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;

namespace SkyrimRPLauncher.Services;

public sealed class InventorySearchCharacterRow
{
    public Guid CharacterId { get; init; }
    public string CharacterName { get; init; } = string.Empty;
    public Guid AccountId { get; init; }
    public string AccountName { get; init; } = string.Empty;
    public int? ProfileId { get; init; }
    public bool Online { get; init; }
    public long? ActorId { get; init; }
    public DateTimeOffset? LastSeenAt { get; init; }

    public string OnlineLabel => Online ? "Online" : "Offline";
    public string Subtitle =>
        $"{AccountName} · profile {(ProfileId?.ToString() ?? "—")} · {OnlineLabel}";
}

public sealed class InventoryItemRow
{
    public int BaseId { get; init; }
    public string FormIdHex { get; init; } = string.Empty;
    public string DisplayName { get; init; } = string.Empty;
    public string? PluginName { get; init; }
    public string? EditorId { get; init; }
    public int Quantity { get; init; }
    public bool Worn { get; init; }
    public bool WornLeft { get; init; }
    public bool Equipped { get; init; }
    public double? Health { get; init; }
    public int? EnchantmentId { get; init; }
    public bool Unknown { get; init; }
    public string? ItemType { get; init; }

    public string EquippedLabel => Equipped || Worn || WornLeft ? "Sim" : "Não";
    public string EnchantedLabel => EnchantmentId is > 0 ? "Sim" : "Não";
    public string CatalogLabel => Unknown ? "Desconhecido" : "Conhecido";
    public string DurabilityLabel => Health is null ? "—" : $"{Health:0.##}";
    public string TitleLine => $"{DisplayName} ×{Quantity}";
    public string DetailLine =>
        $"{FormIdHex} · {PluginName ?? "—"} · Eq:{EquippedLabel} · Enc:{EnchantedLabel} · {CatalogLabel}";
}

public sealed class CharacterInventoryView
{
    public Guid CharacterId { get; init; }
    public string? CharacterName { get; init; }
    public Guid? AccountId { get; init; }
    public int? ProfileId { get; init; }
    public bool Online { get; init; }
    public int Revision { get; init; }
    public string Source { get; init; } = string.Empty;
    public string? SourceApi { get; init; }
    public DateTimeOffset? CapturedAt { get; init; }
    public bool IsStale { get; init; }
    public bool NeverSynced { get; init; }
    public int TotalEntries { get; init; }
    public int PendingCommands { get; init; }
    public bool RequiresReconciliation { get; init; }
    public string? Note { get; init; }
    public IReadOnlyList<InventoryItemRow> Items { get; init; } = Array.Empty<InventoryItemRow>();

    public string SourceLabel => (SourceApi ?? Source) switch
    {
        "LIVE" or "SKYMP_LIVE" or "FAKE" => "Live",
        "SNAPSHOT" or "CACHED_SNAPSHOT" => "Snapshot",
        "CACHE" => "Cache",
        "NEVER_SYNCED" or "EMPTY" => "Nunca sincronizado",
        _ => SourceApi ?? Source
    };

    public string OnlineLabel => Online ? "Online" : "Offline";
}

public sealed class InventoryMutationResult
{
    public Guid TransactionId { get; init; }
    public string Status { get; init; } = string.Empty;
    public bool CharacterOnline { get; init; }
    public Guid? CommandId { get; init; }
    public string? CommandStatus { get; init; }
    public string? CorrelationId { get; init; }
    public bool IdempotentReplay { get; init; }
    public string? ErrorCode { get; init; }
    public string? ErrorMessage { get; init; }
    public string? Note { get; init; }
    public int? PreviousQuantity { get; init; }
    public int? CurrentQuantity { get; init; }
    public int? BaseId { get; init; }
}

public sealed class InventoryHistoryRow
{
    public Guid TransactionId { get; init; }
    public string Operation { get; init; } = string.Empty;
    public string Status { get; init; } = string.Empty;
    public string ItemDisplay { get; init; } = string.Empty;
    public int? BaseId { get; init; }
    public int? RequestedQuantity { get; init; }
    public int? BeforeQuantity { get; init; }
    public int? AfterQuantity { get; init; }
    public string? Reason { get; init; }
    public string CreatedByDisplay { get; init; } = string.Empty;
    public DateTimeOffset? CreatedAt { get; init; }
    public DateTimeOffset? AppliedAt { get; init; }
    public string? CorrelationId { get; init; }
    public string? ErrorCode { get; init; }
    public string? ErrorMessage { get; init; }

    public string StatusLabel => InventoryUiHelpers.StatusLabel(Status);
    public string SummaryLine =>
        $"{Operation} · {ItemDisplay} ×{(RequestedQuantity?.ToString() ?? "—")}";
}

public sealed class InventoryAuditEventRow
{
    public string Event { get; init; } = string.Empty;
    public string Action { get; init; } = string.Empty;
    public string? Status { get; init; }
    public DateTimeOffset? At { get; init; }
    public int? PreviousQuantity { get; init; }
    public int? CurrentQuantity { get; init; }
    public string? ErrorCode { get; init; }
    public string? ErrorMessage { get; init; }
}

public sealed class InventoryCommandRow
{
    public Guid CommandId { get; init; }
    public Guid? TransactionId { get; init; }
    public string Operation { get; init; } = string.Empty;
    public string Status { get; init; } = string.Empty;
    public string ItemDisplay { get; init; } = string.Empty;
    public int Quantity { get; init; }
    public int Attempts { get; init; }
    public int MaxAttempts { get; init; }
    public DateTimeOffset? NextAttemptAt { get; init; }
    public string? LastErrorCode { get; init; }
    public DateTimeOffset? CreatedAt { get; init; }
    public bool CanCancel { get; init; }

    public string StatusLabel => InventoryUiHelpers.StatusLabel(Status);
    public string SummaryLine =>
        $"{Operation} · {ItemDisplay} ×{Quantity} · tentativas {Attempts}/{MaxAttempts}";
}

public sealed class InventoryReconciliationItemRow
{
    public int BaseId { get; init; }
    public string DivergenceType { get; init; } = string.Empty;
    public int? SnapshotQuantity { get; init; }
    public int? LiveQuantity { get; init; }
    public int? ExpectedQuantity { get; init; }
    public string Severity { get; init; } = string.Empty;

    public string TitleLine => $"{DivergenceType} · {Severity}";
    public string DetailLine =>
        $"baseId {BaseId} · snap {SnapshotQuantity?.ToString() ?? "—"} · live {LiveQuantity?.ToString() ?? "—"}";
}

public sealed class InventoryReconciliationView
{
    public Guid ReconciliationId { get; init; }
    public string Status { get; init; } = string.Empty;
    public string Severity { get; init; } = string.Empty;
    public IReadOnlyDictionary<string, int> Summary { get; init; } = new Dictionary<string, int>();
    public IReadOnlyList<InventoryReconciliationItemRow> Items { get; init; } = Array.Empty<InventoryReconciliationItemRow>();
    public IReadOnlyList<string> UncertainSummaries { get; init; } = Array.Empty<string>();
    public string? LiveSource { get; init; }
    public int? SnapshotRevision { get; init; }
    public int? LiveRevision { get; init; }
    public string? CorrelationId { get; init; }

    public string SummaryText
    {
        get
        {
            Summary.TryGetValue("missingItems", out var m);
            Summary.TryGetValue("extraItems", out var e);
            Summary.TryGetValue("quantityMismatches", out var q);
            Summary.TryGetValue("uncertainTransactions", out var u);
            return $"Faltantes: {m} · Extras: {e} · Qtd divergente: {q} · Incertas: {u}";
        }
    }
}

public static class InventoryUiHelpers
{
    public static string StatusLabel(string? status) => (status ?? "").ToUpperInvariant() switch
    {
        "APPLIED" => "✓ Aplicado",
        "QUEUED" => "⏳ Aguardando login",
        "PENDING" => "⏳ Pendente",
        "APPLYING" or "VALIDATING" => "↻ Processando",
        "REQUIRES_RECONCILIATION" => "⚠ Requer verificação",
        "FAILED" => "✕ Falhou",
        "CANCELLED" => "⊘ Cancelado",
        "DEAD_LETTER" => "✕ Dead letter",
        _ => status ?? "—"
    };

    public static string MapError(string? codeOrMessage)
    {
        var key = (codeOrMessage ?? "").Trim();
        return key switch
        {
            "INVENTORY_LOCK_TIMEOUT" => "Outra operação está alterando este inventário. Tente novamente.",
            "PLAYER_OFFLINE" => "O personagem está offline. A operação foi colocada na fila.",
            "INSUFFICIENT_QUANTITY" => "O personagem não possui a quantidade necessária.",
            "IDEMPOTENCY_CONFLICT" => "Esta solicitação já foi usada com dados diferentes.",
            "REQUIRES_RECONCILIATION" => "Não foi possível confirmar o resultado. Verifique a reconciliação.",
            "COMMAND_ALREADY_PROCESSING" => "O comando já está sendo processado e não pode ser cancelado.",
            "COMMAND_NOT_CANCELLABLE" => "Este comando não pode mais ser cancelado.",
            "COMMAND_ALREADY_APPLIED" => "O comando já foi aplicado e não pode ser cancelado.",
            "COMMAND_RESULT_UNCERTAIN" => "Há resultado incerto; use a reconciliação.",
            "NEVER_SYNCED" => "Este personagem ainda não possui inventário sincronizado.",
            "REASON_REQUIRED" => "Informe um motivo com pelo menos 3 caracteres.",
            _ => string.IsNullOrWhiteSpace(key) ? "Falha na operação de inventário." : key
        };
    }

    public static string NewIdempotencyKey(Guid adminId, Guid characterId, string op) =>
        $"launcher:{adminId:N}:{characterId:N}:{op}:{Guid.NewGuid():N}";
}
