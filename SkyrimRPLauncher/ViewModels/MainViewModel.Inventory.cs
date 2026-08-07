using System.Collections.ObjectModel;
using System.Windows.Input;
using System.Windows.Threading;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services;

namespace SkyrimRPLauncher.ViewModels;

public sealed partial class MainViewModel
{
    private readonly DispatcherTimer _inventoryPollTimer = new();
    private CancellationTokenSource? _inventoryPollCts;
    private Guid? _inventoryPollCharacterId;
    private string? _pendingGrantIdempotencyKey;
    private string? _pendingRemoveIdempotencyKey;
    private string? _pendingResolveIdempotencyKey;
    private DateTimeOffset? _applyingPollDeadline;

    private InventorySearchCharacterRow? _selectedInventoryCharacter;
    private InventoryItemRow? _selectedInventoryItem;
    private InventoryHistoryRow? _selectedInventoryHistory;
    private InventoryCommandRow? _selectedInventoryCommand;
    private CharacterInventoryView? _inventoryDetail;
    private InventoryReconciliationView? _inventoryReconciliation;
    private string _inventorySearchQuery = string.Empty;
    private string _inventoryItemFilter = string.Empty;
    private string _inventoryPanel = "items"; // items | history | commands | reconcile
    private string _inventoryStatusText = string.Empty;
    private string _inventoryHeaderText = string.Empty;
    private bool _isInventoryAddOpen;
    private bool _isInventoryRemoveOpen;
    private bool _isInventoryConfirmOpen;
    private string _inventoryAddBaseIdText = string.Empty;
    private string _inventoryAddQuantityText = "1";
    private string _inventoryAddReason = string.Empty;
    private string _inventoryAddCatalogQuery = string.Empty;
    private string _inventoryRemoveQuantityText = "1";
    private string _inventoryRemoveReason = string.Empty;
    private string _inventoryCancelReason = string.Empty;
    private string _inventoryResolveReason = string.Empty;
    private string _inventoryResolveKind = "ACCEPT_LIVE_AS_NEW_SNAPSHOT";
    private string _inventoryConfirmSummary = string.Empty;
    private bool _inventoryConfirmIsGrant = true;
    private bool _inventoryUnknownItemConfirmed;

    private void InitInventoryCollections()
    {
        InventorySearchResults = new ObservableCollection<InventorySearchCharacterRow>();
        InventoryItems = new ObservableCollection<InventoryItemRow>();
        InventoryHistoryItems = new ObservableCollection<InventoryHistoryRow>();
        InventoryCommands = new ObservableCollection<InventoryCommandRow>();
        InventoryAuditEvents = new ObservableCollection<InventoryAuditEventRow>();
        InventoryAddCatalog = new ObservableCollection<AdminItemCatalogRow>();
        InventoryReconciliationItems = new ObservableCollection<InventoryReconciliationItemRow>();
        InventoryUncertainTexts = new ObservableCollection<string>();
        _inventoryPollTimer.Tick += async (_, _) => await InventoryPollTickAsync().ConfigureAwait(true);
    }

    private void InitInventoryCommands()
    {
        InventorySearchCommand = new AsyncRelayCommand(InventorySearchAsync, () => !IsBusy && IsAdminOpen);
        InventoryOpenCharacterCommand = new AsyncRelayCommand(InventoryOpenSelectedAsync, () => !IsBusy && SelectedInventoryCharacter is not null);
        InventoryRefreshCommand = new AsyncRelayCommand(() => LoadInventoryDetailAsync(forceRefresh: true), () => !IsBusy && InventoryDetail is not null);
        InventoryShowItemsCommand = new RelayCommand(() => InventoryPanel = "items");
        InventoryShowHistoryCommand = new AsyncRelayCommand(LoadInventoryHistoryAsync, () => InventoryDetail is not null);
        InventoryShowCommandsCommand = new AsyncRelayCommand(LoadInventoryCommandsAsync, () => InventoryDetail is not null);
        InventoryShowReconcileCommand = new AsyncRelayCommand(RunInventoryReconcileAsync, () => InventoryDetail is not null && CanReconcileInventory);
        InventoryOpenAddCommand = new AsyncRelayCommand(OpenInventoryAddAsync, () => CanGrantInventory && InventoryDetail is not null);
        InventoryOpenRemoveCommand = new RelayCommand(OpenInventoryRemove, () => CanRemoveInventory && SelectedInventoryItem is not null);
        InventoryConfirmOperationCommand = new AsyncRelayCommand(ConfirmInventoryOperationAsync, () => !IsBusy && IsInventoryConfirmOpen);
        InventoryCancelConfirmCommand = new RelayCommand(CloseInventoryModals);
        InventorySubmitAddCommand = new RelayCommand(PrepareInventoryGrantConfirm, () => CanGrantInventory);
        InventorySubmitRemoveCommand = new RelayCommand(PrepareInventoryRemoveConfirm, () => CanRemoveInventory);
        InventoryCancelCommandCommand = new AsyncRelayCommand(CancelSelectedInventoryCommandAsync, () => CanCancelInventoryPending && SelectedInventoryCommand?.CanCancel == true);
        InventoryLoadAuditCommand = new AsyncRelayCommand(LoadSelectedInventoryAuditAsync, () => SelectedInventoryHistory is not null && CanViewInventoryAudit);
        InventoryResolveCommand = new AsyncRelayCommand(ResolveInventoryReconciliationAsync, () => CanReconcileInventory && InventoryReconciliation is not null);
        InventorySearchCatalogCommand = new AsyncRelayCommand(LoadInventoryAddCatalogAsync, () => !IsBusy);
        InventoryFilterItemsCommand = new RelayCommand(ApplyInventoryItemFilter);
    }

    public bool CanGrantInventory =>
        _auth.Account?.HasPermission(PermissionCodes.InventoryGrant) == true
        || _auth.Account?.HasPermission(PermissionCodes.InventoryAdjust) == true;
    public bool CanRemoveInventory => _auth.Account?.HasPermission(PermissionCodes.InventoryRemove) == true;
    public bool CanReconcileInventory => _auth.Account?.HasPermission(PermissionCodes.InventoryReconcile) == true;
    public bool CanViewInventoryAudit =>
        _auth.Account?.HasPermission(PermissionCodes.InventoryViewAudit) == true
        || _auth.Account?.HasPermission(PermissionCodes.AuditRead) == true;
    public bool CanCancelInventoryPending =>
        _auth.Account?.HasPermission(PermissionCodes.InventoryCancelPending) == true
        || _auth.Account?.HasPermission(PermissionCodes.InventoryAdjust) == true;

    public bool IsInventoryItemsPanel => InventoryPanel == "items";
    public bool IsInventoryHistoryPanel => InventoryPanel == "history";
    public bool IsInventoryCommandsPanel => InventoryPanel == "commands";
    public bool IsInventoryReconcilePanel => InventoryPanel == "reconcile";

    public ObservableCollection<InventorySearchCharacterRow> InventorySearchResults { get; private set; } = null!;
    public ObservableCollection<InventoryItemRow> InventoryItems { get; private set; } = null!;
    public ObservableCollection<InventoryHistoryRow> InventoryHistoryItems { get; private set; } = null!;
    public ObservableCollection<InventoryCommandRow> InventoryCommands { get; private set; } = null!;
    public ObservableCollection<InventoryAuditEventRow> InventoryAuditEvents { get; private set; } = null!;
    public ObservableCollection<AdminItemCatalogRow> InventoryAddCatalog { get; private set; } = null!;
    public ObservableCollection<InventoryReconciliationItemRow> InventoryReconciliationItems { get; private set; } = null!;
    public ObservableCollection<string> InventoryUncertainTexts { get; private set; } = null!;

    public ICommand InventorySearchCommand { get; private set; } = null!;
    public ICommand InventoryOpenCharacterCommand { get; private set; } = null!;
    public ICommand InventoryRefreshCommand { get; private set; } = null!;
    public ICommand InventoryShowItemsCommand { get; private set; } = null!;
    public ICommand InventoryShowHistoryCommand { get; private set; } = null!;
    public ICommand InventoryShowCommandsCommand { get; private set; } = null!;
    public ICommand InventoryShowReconcileCommand { get; private set; } = null!;
    public ICommand InventoryOpenAddCommand { get; private set; } = null!;
    public ICommand InventoryOpenRemoveCommand { get; private set; } = null!;
    public ICommand InventoryConfirmOperationCommand { get; private set; } = null!;
    public ICommand InventoryCancelConfirmCommand { get; private set; } = null!;
    public ICommand InventorySubmitAddCommand { get; private set; } = null!;
    public ICommand InventorySubmitRemoveCommand { get; private set; } = null!;
    public ICommand InventoryCancelCommandCommand { get; private set; } = null!;
    public ICommand InventoryLoadAuditCommand { get; private set; } = null!;
    public ICommand InventoryResolveCommand { get; private set; } = null!;
    public ICommand InventorySearchCatalogCommand { get; private set; } = null!;
    public ICommand InventoryFilterItemsCommand { get; private set; } = null!;

    public InventorySearchCharacterRow? SelectedInventoryCharacter
    {
        get => _selectedInventoryCharacter;
        set
        {
            if (SetProperty(ref _selectedInventoryCharacter, value))
                (InventoryOpenCharacterCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
        }
    }

    public InventoryItemRow? SelectedInventoryItem
    {
        get => _selectedInventoryItem;
        set
        {
            if (SetProperty(ref _selectedInventoryItem, value))
                (InventoryOpenRemoveCommand as RelayCommand)?.RaiseCanExecuteChanged();
        }
    }

    public InventoryHistoryRow? SelectedInventoryHistory
    {
        get => _selectedInventoryHistory;
        set
        {
            if (SetProperty(ref _selectedInventoryHistory, value))
                (InventoryLoadAuditCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
        }
    }

    public InventoryCommandRow? SelectedInventoryCommand
    {
        get => _selectedInventoryCommand;
        set
        {
            if (SetProperty(ref _selectedInventoryCommand, value))
                (InventoryCancelCommandCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
        }
    }

    public CharacterInventoryView? InventoryDetail
    {
        get => _inventoryDetail;
        private set
        {
            if (SetProperty(ref _inventoryDetail, value))
            {
                OnPropertyChanged(nameof(HasInventoryDetail));
                (InventoryRefreshCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
                (InventoryShowHistoryCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
                (InventoryShowCommandsCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
                (InventoryShowReconcileCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
                (InventoryOpenAddCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
            }
        }
    }

    public InventoryReconciliationView? InventoryReconciliation
    {
        get => _inventoryReconciliation;
        private set
        {
            if (SetProperty(ref _inventoryReconciliation, value))
            {
                InventoryReconciliationItems.Clear();
                InventoryUncertainTexts.Clear();
                if (value is not null)
                {
                    foreach (var item in value.Items)
                        InventoryReconciliationItems.Add(item);
                    foreach (var text in value.UncertainSummaries)
                        InventoryUncertainTexts.Add(text);
                }
                (InventoryResolveCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
            }
        }
    }

    public bool HasInventoryDetail => InventoryDetail is not null;

    public string InventorySearchQuery
    {
        get => _inventorySearchQuery;
        set => SetProperty(ref _inventorySearchQuery, value);
    }

    public string InventoryItemFilter
    {
        get => _inventoryItemFilter;
        set => SetProperty(ref _inventoryItemFilter, value);
    }

    public string InventoryPanel
    {
        get => _inventoryPanel;
        set
        {
            if (SetProperty(ref _inventoryPanel, value))
            {
                OnPropertyChanged(nameof(IsInventoryItemsPanel));
                OnPropertyChanged(nameof(IsInventoryHistoryPanel));
                OnPropertyChanged(nameof(IsInventoryCommandsPanel));
                OnPropertyChanged(nameof(IsInventoryReconcilePanel));
            }
        }
    }

    public string InventoryStatusText
    {
        get => _inventoryStatusText;
        set => SetProperty(ref _inventoryStatusText, value);
    }

    public string InventoryHeaderText
    {
        get => _inventoryHeaderText;
        set => SetProperty(ref _inventoryHeaderText, value);
    }

    public bool IsInventoryAddOpen
    {
        get => _isInventoryAddOpen;
        set => SetProperty(ref _isInventoryAddOpen, value);
    }

    public bool IsInventoryRemoveOpen
    {
        get => _isInventoryRemoveOpen;
        set => SetProperty(ref _isInventoryRemoveOpen, value);
    }

    public bool IsInventoryConfirmOpen
    {
        get => _isInventoryConfirmOpen;
        set
        {
            if (SetProperty(ref _isInventoryConfirmOpen, value))
                (InventoryConfirmOperationCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
        }
    }

    public string InventoryAddBaseIdText
    {
        get => _inventoryAddBaseIdText;
        set => SetProperty(ref _inventoryAddBaseIdText, value);
    }

    public string InventoryAddQuantityText
    {
        get => _inventoryAddQuantityText;
        set => SetProperty(ref _inventoryAddQuantityText, value);
    }

    public string InventoryAddReason
    {
        get => _inventoryAddReason;
        set => SetProperty(ref _inventoryAddReason, value);
    }

    public string InventoryAddCatalogQuery
    {
        get => _inventoryAddCatalogQuery;
        set => SetProperty(ref _inventoryAddCatalogQuery, value);
    }

    public string InventoryRemoveQuantityText
    {
        get => _inventoryRemoveQuantityText;
        set => SetProperty(ref _inventoryRemoveQuantityText, value);
    }

    public string InventoryRemoveReason
    {
        get => _inventoryRemoveReason;
        set => SetProperty(ref _inventoryRemoveReason, value);
    }

    public string InventoryCancelReason
    {
        get => _inventoryCancelReason;
        set => SetProperty(ref _inventoryCancelReason, value);
    }

    public string InventoryResolveReason
    {
        get => _inventoryResolveReason;
        set => SetProperty(ref _inventoryResolveReason, value);
    }

    public string InventoryResolveKind
    {
        get => _inventoryResolveKind;
        set => SetProperty(ref _inventoryResolveKind, value);
    }

    public string InventoryConfirmSummary
    {
        get => _inventoryConfirmSummary;
        set => SetProperty(ref _inventoryConfirmSummary, value);
    }

    public bool InventoryUnknownItemConfirmed
    {
        get => _inventoryUnknownItemConfirmed;
        set => SetProperty(ref _inventoryUnknownItemConfirmed, value);
    }

    private AdminItemCatalogRow? _selectedInventoryAddCatalogItem;

    public AdminItemCatalogRow? SelectedInventoryAddCatalogItem
    {
        get => _selectedInventoryAddCatalogItem;
        set
        {
            if (SetProperty(ref _selectedInventoryAddCatalogItem, value) && value is not null)
                InventoryAddBaseIdText = value.BaseId > 0 ? $"0x{value.BaseId:X8}" : value.Id;
        }
    }

    private void NotifyInventoryPermissionProps()
    {
        OnPropertyChanged(nameof(ShowAdminInventory));
        OnPropertyChanged(nameof(CanGrantInventory));
        OnPropertyChanged(nameof(CanRemoveInventory));
        OnPropertyChanged(nameof(CanReconcileInventory));
        OnPropertyChanged(nameof(CanViewInventoryAudit));
        OnPropertyChanged(nameof(CanCancelInventoryPending));
    }

    private void ClearInventoryState()
    {
        StopInventoryPolling();
        InventorySearchResults.Clear();
        InventoryItems.Clear();
        InventoryHistoryItems.Clear();
        InventoryCommands.Clear();
        InventoryAuditEvents.Clear();
        InventoryAddCatalog.Clear();
        InventoryReconciliationItems.Clear();
        InventoryUncertainTexts.Clear();
        SelectedInventoryCharacter = null;
        SelectedInventoryItem = null;
        SelectedInventoryHistory = null;
        SelectedInventoryCommand = null;
        InventoryDetail = null;
        InventoryReconciliation = null;
        InventoryStatusText = string.Empty;
        InventoryHeaderText = string.Empty;
        CloseInventoryModals();
        _pendingGrantIdempotencyKey = null;
        _pendingRemoveIdempotencyKey = null;
        _pendingResolveIdempotencyKey = null;
    }

    private void CloseInventoryModals()
    {
        IsInventoryAddOpen = false;
        IsInventoryRemoveOpen = false;
        IsInventoryConfirmOpen = false;
        InventoryConfirmSummary = string.Empty;
    }

    private async Task InventorySearchAsync()
    {
        try
        {
            InventoryStatusText = "Buscando…";
            var (items, error) = await _adminApi.SearchInventoryCharactersAsync(InventorySearchQuery).ConfigureAwait(true);
            InventorySearchResults.Clear();
            foreach (var item in items)
                InventorySearchResults.Add(item);
            InventoryStatusText = error ?? $"{items.Count} resultado(s)";
        }
        catch (Exception ex)
        {
            _logger.Error("Falha na busca de inventário admin.", ex);
            InventoryStatusText = "Falha na busca. Veja os logs do launcher.";
        }
    }

    private async Task InventoryOpenSelectedAsync()
    {
        if (SelectedInventoryCharacter is null) return;
        InventoryPanel = "items";
        await LoadInventoryDetailAsync(forceRefresh: true).ConfigureAwait(true);
    }

    private async Task LoadInventoryDetailAsync(bool forceRefresh)
    {
        var characterId = SelectedInventoryCharacter?.CharacterId ?? InventoryDetail?.CharacterId;
        if (characterId is null) return;

        InventoryStatusText = "Carregando inventário…";
        var (inv, error) = await _adminApi.GetCharacterInventoryAsync(
            characterId.Value,
            string.IsNullOrWhiteSpace(InventoryItemFilter) ? null : InventoryItemFilter,
            forceRefresh: forceRefresh).ConfigureAwait(true);

        if (error is not null || inv is null)
        {
            InventoryStatusText = error ?? "Inventário indisponível.";
            return;
        }

        InventoryDetail = inv;
        ApplyInventoryItemFilter();
        InventoryHeaderText =
            $"{inv.CharacterName ?? "Personagem"} · {inv.CharacterId}\n" +
            $"Profile: {inv.ProfileId?.ToString() ?? "—"} · {inv.OnlineLabel} · Origem: {inv.SourceLabel}\n" +
            $"Revisão: {inv.Revision} · Pendentes: {inv.PendingCommands} · " +
            (inv.NeverSynced
                ? "Nunca sincronizado"
                : inv.RequiresReconciliation
                    ? "Requer reconciliação"
                    : $"Última sync: {inv.CapturedAt?.ToLocalTime():g}");
        InventoryStatusText = inv.NeverSynced
            ? InventoryUiHelpers.MapError("NEVER_SYNCED")
            : $"{inv.TotalEntries} entrys · {inv.SourceLabel}";
        StartInventoryPolling(characterId.Value, inv.Online);
    }

    private void ApplyInventoryItemFilter()
    {
        InventoryItems.Clear();
        if (InventoryDetail is null) return;
        var filter = InventoryItemFilter.Trim();
        foreach (var item in InventoryDetail.Items)
        {
            if (!string.IsNullOrEmpty(filter))
            {
                var hay = $"{item.DisplayName} {item.FormIdHex} {item.BaseId} {item.EditorId} {item.PluginName}";
                if (hay.IndexOf(filter, StringComparison.OrdinalIgnoreCase) < 0)
                    continue;
            }
            InventoryItems.Add(item);
        }
    }

    private async Task OpenInventoryAddAsync()
    {
        if (InventoryDetail is null) return;
        await LoadInventoryDetailAsync(forceRefresh: true).ConfigureAwait(true);
        InventoryAddQuantityText = "1";
        InventoryAddReason = string.Empty;
        InventoryUnknownItemConfirmed = false;
        _pendingGrantIdempotencyKey = null;
        IsInventoryAddOpen = true;
        await LoadInventoryAddCatalogAsync().ConfigureAwait(true);
    }

    private async Task LoadInventoryAddCatalogAsync()
    {
        var (items, _) = await _adminApi.SearchItemCatalogAsync(InventoryAddCatalogQuery).ConfigureAwait(true);
        InventoryAddCatalog.Clear();
        foreach (var item in items)
            InventoryAddCatalog.Add(item);
    }

    private void OpenInventoryRemove()
    {
        if (SelectedInventoryItem is null || InventoryDetail is null) return;
        InventoryRemoveQuantityText = "1";
        InventoryRemoveReason = string.Empty;
        _pendingRemoveIdempotencyKey = null;
        IsInventoryRemoveOpen = true;
    }

    private bool TryParseBaseId(string text, out int baseId)
    {
        baseId = 0;
        text = text.Trim();
        if (text.StartsWith("0x", StringComparison.OrdinalIgnoreCase))
            return int.TryParse(text[2..], System.Globalization.NumberStyles.HexNumber, null, out baseId);
        return int.TryParse(text, out baseId) && baseId > 0;
    }

    private void PrepareInventoryGrantConfirm()
    {
        if (InventoryDetail is null) return;
        if (!TryParseBaseId(InventoryAddBaseIdText, out var baseId))
        {
            InventoryStatusText = "Base ID inválido.";
            return;
        }
        if (!int.TryParse(InventoryAddQuantityText, out var qty) || qty < 1)
        {
            InventoryStatusText = "Quantidade inválida.";
            return;
        }
        if (InventoryAddReason.Trim().Length < 3)
        {
            InventoryStatusText = InventoryUiHelpers.MapError("REASON_REQUIRED");
            return;
        }

        var known = InventoryAddCatalog.Any(c => c.BaseId == baseId)
                    || InventoryItems.Any(i => i.BaseId == baseId && !i.Unknown);
        if (!known && !InventoryUnknownItemConfirmed)
        {
            InventoryStatusText = "Item desconhecido no catálogo. Confirme o aviso antes de continuar.";
            return;
        }

        var current = InventoryItems.Where(i => i.BaseId == baseId).Sum(i => i.Quantity);
        var name = InventoryAddCatalog.FirstOrDefault(c => c.BaseId == baseId)?.Name
                   ?? InventoryItems.FirstOrDefault(i => i.BaseId == baseId)?.DisplayName
                   ?? $"0x{baseId:X8}";
        _inventoryConfirmIsGrant = true;
        _pendingGrantIdempotencyKey ??= InventoryUiHelpers.NewIdempotencyKey(
            _auth.Account?.Id ?? Guid.Empty, InventoryDetail.CharacterId, "grant");
        InventoryConfirmSummary =
            $"Personagem: {InventoryDetail.CharacterName}\n" +
            $"Item: {name}\n" +
            $"Base ID: 0x{baseId:X8}\n" +
            $"Quantidade atual exibida: {current}\n" +
            $"Quantidade a adicionar: {qty}\n" +
            $"Resultado esperado: {current + qty}\n" +
            $"Motivo: {InventoryAddReason.Trim()}\n\n" +
            "A quantidade atual será validada novamente pelo servidor.";
        IsInventoryConfirmOpen = true;
    }

    private void PrepareInventoryRemoveConfirm()
    {
        if (InventoryDetail is null || SelectedInventoryItem is null) return;
        if (!int.TryParse(InventoryRemoveQuantityText, out var qty) || qty < 1)
        {
            InventoryStatusText = "Quantidade inválida.";
            return;
        }
        if (qty > SelectedInventoryItem.Quantity)
        {
            InventoryStatusText = "Não é possível remover mais do que a quantidade exibida.";
            return;
        }
        if (InventoryRemoveReason.Trim().Length < 3)
        {
            InventoryStatusText = InventoryUiHelpers.MapError("REASON_REQUIRED");
            return;
        }

        _inventoryConfirmIsGrant = false;
        _pendingRemoveIdempotencyKey ??= InventoryUiHelpers.NewIdempotencyKey(
            _auth.Account?.Id ?? Guid.Empty, InventoryDetail.CharacterId, "remove");
        var warn = SelectedInventoryItem.Equipped || SelectedInventoryItem.Worn || SelectedInventoryItem.WornLeft
            ? "\n\nEste item possui uma stack equipada. O backend priorizará stacks não equipadas."
            : "";
        InventoryConfirmSummary =
            $"Personagem: {InventoryDetail.CharacterName}\n" +
            $"Item: {SelectedInventoryItem.DisplayName}\n" +
            $"Base ID: {SelectedInventoryItem.FormIdHex}\n" +
            $"Quantidade disponível: {SelectedInventoryItem.Quantity}\n" +
            $"Quantidade a remover: {qty}\n" +
            $"Motivo: {InventoryRemoveReason.Trim()}\n\n" +
            "A quantidade atual será validada novamente pelo servidor." + warn;
        IsInventoryConfirmOpen = true;
    }

    private async Task ConfirmInventoryOperationAsync()
    {
        if (InventoryDetail is null) return;
        InventoryStatusText = "Enviando operação…";

        InventoryMutationResult? result;
        string? error;
        if (_inventoryConfirmIsGrant)
        {
            if (!TryParseBaseId(InventoryAddBaseIdText, out var baseId))
            {
                InventoryStatusText = "Base ID inválido.";
                return;
            }
            int.TryParse(InventoryAddQuantityText, out var qty);
            _pendingGrantIdempotencyKey ??= InventoryUiHelpers.NewIdempotencyKey(
                _auth.Account?.Id ?? Guid.Empty, InventoryDetail.CharacterId, "grant");
            (result, error) = await _adminApi.GrantInventoryItemAsync(
                InventoryDetail.CharacterId,
                baseId,
                qty,
                InventoryAddReason.Trim(),
                _pendingGrantIdempotencyKey).ConfigureAwait(true);
        }
        else
        {
            if (SelectedInventoryItem is null) return;
            int.TryParse(InventoryRemoveQuantityText, out var qty);
            _pendingRemoveIdempotencyKey ??= InventoryUiHelpers.NewIdempotencyKey(
                _auth.Account?.Id ?? Guid.Empty, InventoryDetail.CharacterId, "remove");
            (result, error) = await _adminApi.RemoveInventoryItemAsync(
                InventoryDetail.CharacterId,
                SelectedInventoryItem.BaseId,
                qty,
                InventoryRemoveReason.Trim(),
                _pendingRemoveIdempotencyKey).ConfigureAwait(true);
        }

        if (error is not null || result is null)
        {
            InventoryStatusText = error ?? "Falha na operação.";
            return;
        }

        InventoryStatusText = $"{InventoryUiHelpers.StatusLabel(result.Status)} · tx {result.TransactionId}";
        if (result.Status is "FAILED" or "REQUIRES_RECONCILIATION")
        {
            InventoryStatusText =
                $"{InventoryUiHelpers.StatusLabel(result.Status)} · {InventoryUiHelpers.MapError(result.ErrorCode)} · tx {result.TransactionId}";
            return;
        }

        CloseInventoryModals();
        if (result.Status is "APPLYING" or "VALIDATING")
            StartApplyingPoll(InventoryDetail.CharacterId);
        else
        {
            _pendingGrantIdempotencyKey = null;
            _pendingRemoveIdempotencyKey = null;
            await LoadInventoryDetailAsync(forceRefresh: true).ConfigureAwait(true);
        }
    }

    private async Task LoadInventoryHistoryAsync()
    {
        if (InventoryDetail is null) return;
        InventoryPanel = "history";
        var (items, total, error) = await _adminApi.GetInventoryHistoryAsync(InventoryDetail.CharacterId).ConfigureAwait(true);
        InventoryHistoryItems.Clear();
        foreach (var item in items)
            InventoryHistoryItems.Add(item);
        InventoryStatusText = error ?? $"{total} transação(ões)";
    }

    private async Task LoadSelectedInventoryAuditAsync()
    {
        if (SelectedInventoryHistory is null) return;
        var (events, error) = await _adminApi.GetInventoryTransactionAuditAsync(SelectedInventoryHistory.TransactionId).ConfigureAwait(true);
        InventoryAuditEvents.Clear();
        foreach (var e in events)
            InventoryAuditEvents.Add(e);
        InventoryStatusText = error
            ?? $"Auditoria {SelectedInventoryHistory.TransactionId} · corr {SelectedInventoryHistory.CorrelationId}";
    }

    private async Task LoadInventoryCommandsAsync()
    {
        if (InventoryDetail is null) return;
        InventoryPanel = "commands";
        var (items, error) = await _adminApi.ListInventoryCommandsAsync(InventoryDetail.CharacterId).ConfigureAwait(true);
        InventoryCommands.Clear();
        foreach (var item in items)
            InventoryCommands.Add(item);
        InventoryStatusText = error ?? $"{items.Count} comando(s)";
    }

    private async Task CancelSelectedInventoryCommandAsync()
    {
        if (InventoryDetail is null || SelectedInventoryCommand is null) return;
        if (InventoryCancelReason.Trim().Length < 3)
        {
            InventoryStatusText = InventoryUiHelpers.MapError("REASON_REQUIRED");
            return;
        }

        var (ok, error) = await _adminApi.CancelInventoryCommandAsync(
            InventoryDetail.CharacterId,
            SelectedInventoryCommand.CommandId,
            InventoryCancelReason.Trim()).ConfigureAwait(true);
        InventoryStatusText = ok ? "Comando cancelado." : (error ?? "Falha ao cancelar.");
        if (ok)
        {
            InventoryCancelReason = string.Empty;
            await LoadInventoryCommandsAsync().ConfigureAwait(true);
            await LoadInventoryDetailAsync(forceRefresh: false).ConfigureAwait(true);
        }
    }

    private async Task RunInventoryReconcileAsync()
    {
        if (InventoryDetail is null) return;
        InventoryPanel = "reconcile";
        InventoryStatusText = "Inspecionando divergências…";
        var (report, error) = await _adminApi.ReconcileCharacterInventoryAsync(InventoryDetail.CharacterId).ConfigureAwait(true);
        InventoryReconciliation = report;
        _pendingResolveIdempotencyKey = null;
        InventoryStatusText = error ?? (report is null ? "Sem relatório." : $"{report.Severity} · {report.SummaryText}");
    }

    private async Task ResolveInventoryReconciliationAsync()
    {
        if (InventoryReconciliation is null || InventoryDetail is null) return;
        if (InventoryResolveReason.Trim().Length < 3)
        {
            InventoryStatusText = InventoryUiHelpers.MapError("REASON_REQUIRED");
            return;
        }

        _pendingResolveIdempotencyKey ??= InventoryUiHelpers.NewIdempotencyKey(
            _auth.Account?.Id ?? Guid.Empty, InventoryDetail.CharacterId, "resolve");
        var (report, error) = await _adminApi.ResolveInventoryReconciliationAsync(
            InventoryReconciliation.ReconciliationId,
            InventoryResolveKind,
            InventoryResolveReason.Trim(),
            _pendingResolveIdempotencyKey).ConfigureAwait(true);
        if (error is not null)
        {
            InventoryStatusText = error;
            return;
        }

        InventoryReconciliation = report ?? InventoryReconciliation;
        InventoryStatusText = "Resolução aplicada.";
        _pendingResolveIdempotencyKey = null;
        await LoadInventoryDetailAsync(forceRefresh: true).ConfigureAwait(true);
    }

    private void StartInventoryPolling(Guid characterId, bool online)
    {
        if (!IsAdminOpen || AdminSection != "inventory")
        {
            StopInventoryPolling();
            return;
        }

        if (_inventoryPollCharacterId == characterId && _inventoryPollTimer.IsEnabled)
        {
            _inventoryPollTimer.Interval = TimeSpan.FromSeconds(online ? 5 : 15);
            return;
        }

        StopInventoryPolling();
        _inventoryPollCharacterId = characterId;
        _inventoryPollCts = new CancellationTokenSource();
        _inventoryPollTimer.Interval = TimeSpan.FromSeconds(online ? 5 : 15);
        _inventoryPollTimer.Start();
    }

    private void StartApplyingPoll(Guid characterId)
    {
        _applyingPollDeadline = DateTimeOffset.UtcNow.AddSeconds(30);
        _inventoryPollCharacterId = characterId;
        _inventoryPollCts?.Cancel();
        _inventoryPollCts = new CancellationTokenSource();
        _inventoryPollTimer.Interval = TimeSpan.FromSeconds(2);
        if (!_inventoryPollTimer.IsEnabled)
            _inventoryPollTimer.Start();
    }

    private void StopInventoryPolling()
    {
        _inventoryPollTimer.Stop();
        _inventoryPollCts?.Cancel();
        _inventoryPollCts = null;
        _inventoryPollCharacterId = null;
        _applyingPollDeadline = null;
    }

    private async Task InventoryPollTickAsync()
    {
        if (!IsAdminOpen || AdminSection != "inventory" || _inventoryPollCharacterId is null)
        {
            StopInventoryPolling();
            return;
        }

        if (_auth.Account is null)
        {
            StopInventoryPolling();
            return;
        }

        if (_applyingPollDeadline is not null && DateTimeOffset.UtcNow > _applyingPollDeadline)
        {
            _applyingPollDeadline = null;
            _pendingGrantIdempotencyKey = null;
            _pendingRemoveIdempotencyKey = null;
            _inventoryPollTimer.Interval = TimeSpan.FromSeconds(InventoryDetail?.Online == true ? 5 : 15);
        }

        var characterId = _inventoryPollCharacterId.Value;
        var (inv, error) = await _adminApi.GetCharacterInventoryAsync(characterId, forceRefresh: false).ConfigureAwait(true);
        if (error is not null || inv is null) return;
        InventoryDetail = inv;
        ApplyInventoryItemFilter();
        if (_applyingPollDeadline is null)
            _inventoryPollTimer.Interval = TimeSpan.FromSeconds(inv.Online ? 5 : 15);
    }
}
