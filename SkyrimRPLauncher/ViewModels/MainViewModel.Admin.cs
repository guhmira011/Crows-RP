using System.Collections.ObjectModel;
using System.Windows.Input;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services;

namespace SkyrimRPLauncher.ViewModels;

public sealed partial class MainViewModel
{
    private bool _isAdminOpen;
    private string _adminSection = "users";
    private string _adminSearchQuery = string.Empty;
    private string _adminStatusText = string.Empty;
    private string _adminInfoText = string.Empty;
    private AdminUserRow? _selectedAdminUser;
    private AdminCharacterRow? _selectedAdminCharacter;
    private AdminSessionRow? _selectedAdminSession;
    private AdminPunishmentRow? _selectedAdminPunishment;
    private AdminReportRow? _selectedAdminReport;
    private AdminAccountRoleRow? _selectedAdminAccountRole;
    private AdminRoleRow? _selectedCatalogRole;
    private AdminItemCatalogRow? _selectedAdminItem;
    private string _adminPunishReason = string.Empty;
    private string _adminElevationPassword = string.Empty;
    private string _adminConfirmUsername = string.Empty;
    private string _adminReportReason = string.Empty;
    private string _adminAssignRoleCode = "MODERATOR";
    private bool _adminMaintenanceEnabled;
    private string _adminItemSearchQuery = string.Empty;
    private string _adminItemCustomFormId = string.Empty;
    private string _adminItemQuantityText = "1";
    private string _adminItemReason = "Entrega administrativa";

    private void InitAdminCollections()
    {
        AdminUsers = new ObservableCollection<AdminUserRow>();
        AdminCharacters = new ObservableCollection<AdminCharacterRow>();
        AdminSessions = new ObservableCollection<AdminSessionRow>();
        AdminPunishments = new ObservableCollection<AdminPunishmentRow>();
        AdminReports = new ObservableCollection<AdminReportRow>();
        AdminAuditItems = new ObservableCollection<AdminAuditRow>();
        AdminRoles = new ObservableCollection<AdminRoleRow>();
        AdminAccountRoles = new ObservableCollection<AdminAccountRoleRow>();
        AdminItemCatalog = new ObservableCollection<AdminItemCatalogRow>();
    }

    private void InitAdminCommands()
    {
        OpenAdminCommand = new AsyncRelayCommand(OpenAdminAsync, () => !IsBusy && CanAccessAdmin);
        CloseAdminCommand = new RelayCommand(() =>
        {
            StopInventoryPolling();
            IsAdminOpen = false;
        });
        AdminSearchCommand = new AsyncRelayCommand(AdminSearchAsync, () => !IsBusy && IsAdminOpen);
        AdminSoftBanCommand = new AsyncRelayCommand(AdminSoftBanAsync, () => !IsBusy && SelectedAdminUser is not null);
        AdminPermanentBanCommand = new AsyncRelayCommand(AdminPermanentBanAsync, () => !IsBusy && SelectedAdminUser is not null);
        SelectAdminSectionCommand = new AsyncRelayCommand(p => SelectAdminSectionAsync(p as string));
        AdminDisableCharacterCommand = new AsyncRelayCommand(AdminDisableCharacterAsync, () => !IsBusy && SelectedAdminCharacter is not null);
        AdminRestoreCharacterCommand = new AsyncRelayCommand(AdminRestoreCharacterAsync, () => !IsBusy && SelectedAdminCharacter is not null);
        AdminResetPositionCommand = new AsyncRelayCommand(AdminResetPositionAsync, () => !IsBusy && SelectedAdminCharacter is not null);
        AdminRevokeSessionCommand = new AsyncRelayCommand(AdminRevokeSessionAsync, () => !IsBusy && SelectedAdminSession is not null);
        AdminRevokeAllSessionsCommand = new AsyncRelayCommand(AdminRevokeAllSessionsAsync, () => !IsBusy && SelectedAdminUser is not null);
        AdminRevokePunishmentCommand = new AsyncRelayCommand(AdminRevokePunishmentAsync, () => !IsBusy && SelectedAdminPunishment is not null);
        AdminCreateReportCommand = new AsyncRelayCommand(AdminCreateReportAsync, () => !IsBusy);
        AdminResolveReportCommand = new AsyncRelayCommand(() => AdminUpdateReportAsync("RESOLVED"), () => !IsBusy && SelectedAdminReport is not null);
        AdminDismissReportCommand = new AsyncRelayCommand(() => AdminUpdateReportAsync("DISMISSED"), () => !IsBusy && SelectedAdminReport is not null);
        AdminAssignRoleCommand = new AsyncRelayCommand(AdminAssignRoleAsync, () => !IsBusy && SelectedAdminUser is not null);
        AdminRevokeRoleCommand = new AsyncRelayCommand(AdminRevokeRoleAsync, () => !IsBusy && SelectedAdminUser is not null && SelectedAdminAccountRole is not null);
        AdminToggleMaintenanceCommand = new AsyncRelayCommand(AdminToggleMaintenanceAsync, () => !IsBusy);
        AdminSearchItemsCommand = new AsyncRelayCommand(LoadAdminItemCatalogAsync, () => !IsBusy && IsAdminOpen);
        AdminGiveItemCommand = new AsyncRelayCommand(AdminGiveItemAsync, () => !IsBusy && CanGiveItems && SelectedAdminCharacter is not null);
    }

    public bool CanAccessAdmin => _auth.Account?.CanAccessAdmin == true;
    public bool ShowAdminUsers => _auth.Account?.HasPermission(PermissionCodes.UsersRead) == true
                                  || _auth.Account?.HasPermission(PermissionCodes.UsersSearch) == true;
    public bool ShowAdminCharacters => _auth.Account?.HasPermission(PermissionCodes.CharactersRead) == true;
    public bool ShowAdminSessions => _auth.Account?.HasPermission(PermissionCodes.SessionsRead) == true;
    public bool ShowAdminPunishments => _auth.Account?.HasPermission(PermissionCodes.PunishmentsRead) == true;
    public bool ShowAdminReports => _auth.Account?.HasPermission(PermissionCodes.ReportsRead) == true;
    public bool ShowAdminAudit => _auth.Account?.HasPermission(PermissionCodes.AuditRead) == true;
    public bool ShowAdminRoles => _auth.Account?.HasPermission(PermissionCodes.RolesRead) == true;
    public bool ShowAdminServers => _auth.Account?.HasPermission(PermissionCodes.ServersRead) == true;
    public bool ShowAdminItems => _auth.Account?.HasPermission(PermissionCodes.InventoryRead) == true
                                  || _auth.Account?.HasPermission(PermissionCodes.InventoryAdjust) == true;
    public bool ShowAdminInventory =>
        _auth.Account?.HasPermission(PermissionCodes.InventoryView) == true
        || _auth.Account?.HasPermission(PermissionCodes.InventoryRead) == true
        || _auth.Account?.HasPermission(PermissionCodes.InventoryGrant) == true
        || _auth.Account?.HasPermission(PermissionCodes.InventoryRemove) == true
        || _auth.Account?.HasPermission(PermissionCodes.InventoryReconcile) == true;
    public bool CanSoftBan => _auth.Account?.HasPermission(PermissionCodes.PunishmentsSoftBan) == true;
    public bool CanPermanentBan => _auth.Account?.HasPermission(PermissionCodes.PunishmentsPermanentBan) == true;
    public bool CanRevokePunishment => _auth.Account?.HasPermission(PermissionCodes.PunishmentsRevoke) == true;
    public bool CanDisableCharacter => _auth.Account?.HasPermission(PermissionCodes.CharactersDisable) == true;
    public bool CanRestoreCharacter => _auth.Account?.HasPermission(PermissionCodes.CharactersRestore) == true;
    public bool CanResetPosition => _auth.Account?.HasPermission(PermissionCodes.CharactersPositionReset) == true;
    public bool CanRevokeSession => _auth.Account?.HasPermission(PermissionCodes.SessionsRevoke) == true;
    public bool CanManageReports => _auth.Account?.HasPermission(PermissionCodes.ReportsManage) == true;
    public bool CanAssignRoles => _auth.Account?.HasPermission(PermissionCodes.RolesAssign) == true;
    public bool CanToggleMaintenance => _auth.Account?.HasPermission(PermissionCodes.ServersMaintenance) == true
                                        || _auth.Account?.HasPermission(PermissionCodes.ServersManage) == true;
    public bool CanGiveItems =>
        _auth.Account?.HasPermission(PermissionCodes.InventoryGrant) == true
        || _auth.Account?.HasPermission(PermissionCodes.InventoryAdjust) == true;

    public bool IsAdminUsersSection => AdminSection == "users";
    public bool IsAdminCharactersSection => AdminSection == "characters";
    public bool IsAdminSessionsSection => AdminSection == "sessions";
    public bool IsAdminPunishmentsSection => AdminSection == "punishments";
    public bool IsAdminReportsSection => AdminSection == "reports";
    public bool IsAdminAuditSection => AdminSection == "audit";
    public bool IsAdminRolesSection => AdminSection == "roles";
    public bool IsAdminServersSection => AdminSection == "servers";
    public bool IsAdminItemsSection => AdminSection == "items";
    public bool IsAdminInventorySection => AdminSection == "inventory";

    public bool IsAdminOpen
    {
        get => _isAdminOpen;
        set
        {
            if (SetProperty(ref _isAdminOpen, value))
                NotifyAuthPanelProps();
        }
    }

    public string AdminSearchQuery
    {
        get => _adminSearchQuery;
        set => SetProperty(ref _adminSearchQuery, value);
    }

    public string AdminStatusText
    {
        get => _adminStatusText;
        set => SetProperty(ref _adminStatusText, value);
    }

    public string AdminInfoText
    {
        get => _adminInfoText;
        set => SetProperty(ref _adminInfoText, value);
    }

    public AdminUserRow? SelectedAdminUser
    {
        get => _selectedAdminUser;
        set
        {
            if (SetProperty(ref _selectedAdminUser, value))
                _ = OnSelectedAdminUserChangedAsync();
        }
    }

    public AdminCharacterRow? SelectedAdminCharacter
    {
        get => _selectedAdminCharacter;
        set
        {
            if (SetProperty(ref _selectedAdminCharacter, value))
                (AdminGiveItemCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
        }
    }

    public AdminSessionRow? SelectedAdminSession
    {
        get => _selectedAdminSession;
        set => SetProperty(ref _selectedAdminSession, value);
    }

    public AdminPunishmentRow? SelectedAdminPunishment
    {
        get => _selectedAdminPunishment;
        set => SetProperty(ref _selectedAdminPunishment, value);
    }

    public AdminReportRow? SelectedAdminReport
    {
        get => _selectedAdminReport;
        set => SetProperty(ref _selectedAdminReport, value);
    }

    public AdminAccountRoleRow? SelectedAdminAccountRole
    {
        get => _selectedAdminAccountRole;
        set => SetProperty(ref _selectedAdminAccountRole, value);
    }

    public AdminRoleRow? SelectedCatalogRole
    {
        get => _selectedCatalogRole;
        set
        {
            if (SetProperty(ref _selectedCatalogRole, value) && value is not null)
                AdminAssignRoleCode = value.Code;
        }
    }

    public string AdminPunishReason
    {
        get => _adminPunishReason;
        set => SetProperty(ref _adminPunishReason, value);
    }

    public string AdminElevationPassword
    {
        get => _adminElevationPassword;
        set => SetProperty(ref _adminElevationPassword, value);
    }

    public string AdminConfirmUsername
    {
        get => _adminConfirmUsername;
        set => SetProperty(ref _adminConfirmUsername, value);
    }

    public string AdminReportReason
    {
        get => _adminReportReason;
        set => SetProperty(ref _adminReportReason, value);
    }

    public string AdminAssignRoleCode
    {
        get => _adminAssignRoleCode;
        set => SetProperty(ref _adminAssignRoleCode, value);
    }

    public bool AdminMaintenanceEnabled
    {
        get => _adminMaintenanceEnabled;
        set => SetProperty(ref _adminMaintenanceEnabled, value);
    }

    public string AdminItemSearchQuery
    {
        get => _adminItemSearchQuery;
        set => SetProperty(ref _adminItemSearchQuery, value);
    }

    public string AdminItemCustomFormId
    {
        get => _adminItemCustomFormId;
        set => SetProperty(ref _adminItemCustomFormId, value);
    }

    public string AdminItemQuantityText
    {
        get => _adminItemQuantityText;
        set => SetProperty(ref _adminItemQuantityText, value);
    }

    public string AdminItemReason
    {
        get => _adminItemReason;
        set => SetProperty(ref _adminItemReason, value);
    }

    public AdminItemCatalogRow? SelectedAdminItem
    {
        get => _selectedAdminItem;
        set
        {
            if (SetProperty(ref _selectedAdminItem, value) && value is not null)
                AdminItemCustomFormId = value.Id;
        }
    }

    public string AdminSection
    {
        get => _adminSection;
        set
        {
            if (SetProperty(ref _adminSection, value))
            {
                OnPropertyChanged(nameof(IsAdminUsersSection));
                OnPropertyChanged(nameof(IsAdminCharactersSection));
                OnPropertyChanged(nameof(IsAdminSessionsSection));
                OnPropertyChanged(nameof(IsAdminPunishmentsSection));
                OnPropertyChanged(nameof(IsAdminReportsSection));
                OnPropertyChanged(nameof(IsAdminAuditSection));
                OnPropertyChanged(nameof(IsAdminRolesSection));
                OnPropertyChanged(nameof(IsAdminServersSection));
                OnPropertyChanged(nameof(IsAdminItemsSection));
                OnPropertyChanged(nameof(IsAdminInventorySection));
            }
        }
    }

    public ICommand OpenAdminCommand { get; private set; } = null!;
    public ICommand CloseAdminCommand { get; private set; } = null!;
    public ICommand AdminSearchCommand { get; private set; } = null!;
    public ICommand AdminSoftBanCommand { get; private set; } = null!;
    public ICommand AdminPermanentBanCommand { get; private set; } = null!;
    public ICommand SelectAdminSectionCommand { get; private set; } = null!;
    public ICommand AdminDisableCharacterCommand { get; private set; } = null!;
    public ICommand AdminRestoreCharacterCommand { get; private set; } = null!;
    public ICommand AdminResetPositionCommand { get; private set; } = null!;
    public ICommand AdminRevokeSessionCommand { get; private set; } = null!;
    public ICommand AdminRevokeAllSessionsCommand { get; private set; } = null!;
    public ICommand AdminRevokePunishmentCommand { get; private set; } = null!;
    public ICommand AdminCreateReportCommand { get; private set; } = null!;
    public ICommand AdminResolveReportCommand { get; private set; } = null!;
    public ICommand AdminDismissReportCommand { get; private set; } = null!;
    public ICommand AdminAssignRoleCommand { get; private set; } = null!;
    public ICommand AdminRevokeRoleCommand { get; private set; } = null!;
    public ICommand AdminToggleMaintenanceCommand { get; private set; } = null!;
    public ICommand AdminSearchItemsCommand { get; private set; } = null!;
    public ICommand AdminGiveItemCommand { get; private set; } = null!;

    public ObservableCollection<AdminUserRow> AdminUsers { get; private set; } = null!;
    public ObservableCollection<AdminCharacterRow> AdminCharacters { get; private set; } = null!;
    public ObservableCollection<AdminSessionRow> AdminSessions { get; private set; } = null!;
    public ObservableCollection<AdminPunishmentRow> AdminPunishments { get; private set; } = null!;
    public ObservableCollection<AdminReportRow> AdminReports { get; private set; } = null!;
    public ObservableCollection<AdminAuditRow> AdminAuditItems { get; private set; } = null!;
    public ObservableCollection<AdminRoleRow> AdminRoles { get; private set; } = null!;
    public ObservableCollection<AdminAccountRoleRow> AdminAccountRoles { get; private set; } = null!;
    public ObservableCollection<AdminItemCatalogRow> AdminItemCatalog { get; private set; } = null!;

    private void NotifyAdminPermissionProps()
    {
        OnPropertyChanged(nameof(CanAccessAdmin));
        OnPropertyChanged(nameof(ShowAdminUsers));
        OnPropertyChanged(nameof(ShowAdminCharacters));
        OnPropertyChanged(nameof(ShowAdminSessions));
        OnPropertyChanged(nameof(ShowAdminPunishments));
        OnPropertyChanged(nameof(ShowAdminReports));
        OnPropertyChanged(nameof(ShowAdminAudit));
        OnPropertyChanged(nameof(ShowAdminRoles));
        OnPropertyChanged(nameof(ShowAdminServers));
        OnPropertyChanged(nameof(ShowAdminItems));
        OnPropertyChanged(nameof(ShowAdminInventory));
        OnPropertyChanged(nameof(CanSoftBan));
        OnPropertyChanged(nameof(CanPermanentBan));
        OnPropertyChanged(nameof(CanRevokePunishment));
        OnPropertyChanged(nameof(CanDisableCharacter));
        OnPropertyChanged(nameof(CanRestoreCharacter));
        OnPropertyChanged(nameof(CanResetPosition));
        OnPropertyChanged(nameof(CanRevokeSession));
        OnPropertyChanged(nameof(CanManageReports));
        OnPropertyChanged(nameof(CanAssignRoles));
        OnPropertyChanged(nameof(CanToggleMaintenance));
        OnPropertyChanged(nameof(CanGiveItems));
        NotifyInventoryPermissionProps();
        (OpenAdminCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
    }

    private void ClearAdminState()
    {
        IsAdminOpen = false;
        ClearInventoryState();
        AdminUsers.Clear();
        AdminCharacters.Clear();
        AdminSessions.Clear();
        AdminPunishments.Clear();
        AdminReports.Clear();
        AdminAuditItems.Clear();
        AdminRoles.Clear();
        AdminAccountRoles.Clear();
        AdminItemCatalog.Clear();
        AdminInfoText = string.Empty;
        AdminStatusText = string.Empty;
        AdminSection = "users";
        SelectedAdminUser = null;
        SelectedAdminCharacter = null;
        SelectedAdminSession = null;
        SelectedAdminPunishment = null;
        SelectedAdminReport = null;
        SelectedAdminAccountRole = null;
        SelectedAdminItem = null;
        NotifyAdminPermissionProps();
    }

    private async Task OpenAdminAsync()
    {
        if (!CanAccessAdmin)
        {
            ShowMessage("Sem permissão administrativa.", isError: true);
            return;
        }

        IsAdminOpen = true;
        var section = ShowAdminUsers ? "users"
            : ShowAdminCharacters ? "characters"
            : ShowAdminSessions ? "sessions"
            : ShowAdminPunishments ? "punishments"
            : ShowAdminReports ? "reports"
            : ShowAdminAudit ? "audit"
            : ShowAdminRoles ? "roles"
            : ShowAdminItems ? "items"
            : ShowAdminInventory ? "inventory"
            : "servers";
        await SelectAdminSectionAsync(section).ConfigureAwait(true);
    }

    private async Task SelectAdminSectionAsync(string? section)
    {
        if (string.IsNullOrWhiteSpace(section))
            return;

        if (AdminSection == "inventory" && section.Trim().ToLowerInvariant() != "inventory")
            StopInventoryPolling();

        AdminSection = section.Trim().ToLowerInvariant();
        AdminInfoText = string.Empty;
        AdminStatusText = "Carregando…";
        await AdminSearchAsync().ConfigureAwait(true);
    }

    private async Task AdminSearchAsync()
    {
        AdminStatusText = "Carregando…";
        switch (AdminSection)
        {
            case "characters":
                await LoadAdminCharactersAsync().ConfigureAwait(true);
                break;
            case "sessions":
            case "punishments":
            case "roles":
            case "users":
                await LoadAdminUsersAsync().ConfigureAwait(true);
                if (SelectedAdminUser is not null)
                    await OnSelectedAdminUserChangedAsync().ConfigureAwait(true);
                break;
            case "reports":
                await LoadAdminUsersAsync().ConfigureAwait(true);
                await LoadAdminReportsAsync().ConfigureAwait(true);
                break;
            case "audit":
                await LoadAdminAuditAsync().ConfigureAwait(true);
                break;
            case "servers":
                await LoadAdminServersAsync().ConfigureAwait(true);
                break;
            case "items":
                await LoadAdminCharactersAsync().ConfigureAwait(true);
                await LoadAdminItemCatalogAsync().ConfigureAwait(true);
                break;
            case "inventory":
                AdminStatusText = "Busque um personagem para abrir o inventário.";
                break;
            default:
                AdminStatusText = "Seção desconhecida.";
                break;
        }
    }

    private async Task LoadAdminUsersAsync()
    {
        var (items, total, error) = await _adminApi.SearchUsersAsync(AdminSearchQuery, 1, 50).ConfigureAwait(true);
        AdminUsers.Clear();
        foreach (var u in items)
            AdminUsers.Add(u);
        AdminStatusText = error ?? $"{total} usuário(s)";
        if (AdminSection == "roles")
            await LoadAdminRolesCatalogAsync().ConfigureAwait(true);
    }

    private async Task LoadAdminCharactersAsync()
    {
        var (items, total, error) = await _adminApi.SearchCharactersAsync(AdminSearchQuery, 1, 50).ConfigureAwait(true);
        AdminCharacters.Clear();
        foreach (var c in items)
            AdminCharacters.Add(c);
        AdminStatusText = error ?? $"{total} personagem(ns)";
    }

    private async Task LoadAdminReportsAsync()
    {
        var (items, total, error) = await _adminApi.ListReportsAsync(1, 50).ConfigureAwait(true);
        AdminReports.Clear();
        foreach (var r in items)
            AdminReports.Add(r);
        AdminStatusText = error ?? $"{total} denúncia(s)";
    }

    private async Task LoadAdminAuditAsync()
    {
        var (items, error) = await _adminApi.ListAuditAsync(1, 50).ConfigureAwait(true);
        AdminAuditItems.Clear();
        foreach (var row in items)
            AdminAuditItems.Add(row);
        AdminStatusText = error ?? $"{items.Count} ação(ões)";
    }

    private async Task LoadAdminRolesCatalogAsync()
    {
        var (items, error) = await _adminApi.ListRolesAsync().ConfigureAwait(true);
        AdminRoles.Clear();
        foreach (var row in items)
            AdminRoles.Add(row);
        if (error is not null)
            AdminStatusText = error;
    }

    private async Task LoadAdminServersAsync()
    {
        var (summary, enabled, error) = await _adminApi.GetServersAsync().ConfigureAwait(true);
        AdminMaintenanceEnabled = enabled;
        AdminInfoText = error ?? summary;
        AdminStatusText = error ?? "Políticas de servidor";
    }

    private async Task OnSelectedAdminUserChangedAsync()
    {
        if (SelectedAdminUser is null)
            return;

        switch (AdminSection)
        {
            case "sessions":
                await LoadSelectedUserSessionsAsync().ConfigureAwait(true);
                break;
            case "punishments":
                await LoadSelectedUserPunishmentsAsync().ConfigureAwait(true);
                break;
            case "roles":
                await LoadSelectedUserRolesAsync().ConfigureAwait(true);
                break;
            case "characters":
                // lista global; seleção de usuário opcional
                break;
        }
    }

    private async Task LoadSelectedUserSessionsAsync()
    {
        if (SelectedAdminUser is null) return;
        var (items, error) = await _adminApi.ListUserSessionsAsync(SelectedAdminUser.Id).ConfigureAwait(true);
        AdminSessions.Clear();
        foreach (var s in items)
            AdminSessions.Add(s);
        AdminStatusText = error ?? $"{items.Count} sessão(ões) de {SelectedAdminUser.Username}";
    }

    private async Task LoadSelectedUserPunishmentsAsync()
    {
        if (SelectedAdminUser is null) return;
        var (items, error) = await _adminApi.ListUserPunishmentsAsync(SelectedAdminUser.Id).ConfigureAwait(true);
        AdminPunishments.Clear();
        foreach (var p in items)
            AdminPunishments.Add(p);
        AdminStatusText = error ?? $"{items.Count} punição(ões) de {SelectedAdminUser.Username}";
    }

    private async Task LoadSelectedUserRolesAsync()
    {
        if (SelectedAdminUser is null) return;
        var (items, error) = await _adminApi.ListUserRolesAsync(SelectedAdminUser.Id).ConfigureAwait(true);
        AdminAccountRoles.Clear();
        foreach (var r in items.Where(x => x.IsActive))
            AdminAccountRoles.Add(r);
        AdminStatusText = error ?? $"Roles ativas de {SelectedAdminUser.Username}: {AdminAccountRoles.Count}";
    }

    private async Task AdminSoftBanAsync()
    {
        if (SelectedAdminUser is null) return;
        if (string.IsNullOrWhiteSpace(AdminPunishReason) || AdminPunishReason.Trim().Length < 3)
        {
            AdminStatusText = "Motivo obrigatório (mín. 3 caracteres).";
            return;
        }

        var expires = DateTimeOffset.UtcNow.AddDays(7);
        var (ok, error) = await _adminApi.SoftBanAsync(SelectedAdminUser.Id, AdminPunishReason.Trim(), expires)
            .ConfigureAwait(true);
        AdminStatusText = ok
            ? $"Soft ban aplicado em {SelectedAdminUser.Username} (7 dias)."
            : (error ?? "Falha");
        if (ok)
        {
            await LoadAdminUsersAsync().ConfigureAwait(true);
            if (AdminSection == "punishments")
                await LoadSelectedUserPunishmentsAsync().ConfigureAwait(true);
        }
    }

    private async Task AdminPermanentBanAsync()
    {
        if (SelectedAdminUser is null) return;
        if (!string.Equals(AdminConfirmUsername.Trim(), SelectedAdminUser.Username, StringComparison.OrdinalIgnoreCase))
        {
            AdminStatusText = "Digite o username do alvo para confirmar o ban permanente.";
            return;
        }

        if (string.IsNullOrWhiteSpace(AdminElevationPassword))
        {
            AdminStatusText = "Informe sua senha para elevation.";
            return;
        }

        var (token, elevErr) = await _adminApi.ElevateAsync(AdminElevationPassword).ConfigureAwait(true);
        if (token is null)
        {
            AdminStatusText = elevErr ?? "Elevation falhou.";
            return;
        }

        var (ok, error) = await _adminApi.PermanentBanAsync(
            SelectedAdminUser.Id, AdminPunishReason.Trim(), token).ConfigureAwait(true);
        AdminElevationPassword = string.Empty;
        AdminStatusText = ok ? "Ban permanente aplicado." : (error ?? "Falha");
        if (ok)
        {
            await LoadAdminUsersAsync().ConfigureAwait(true);
            if (AdminSection == "punishments")
                await LoadSelectedUserPunishmentsAsync().ConfigureAwait(true);
        }
    }

    private async Task AdminDisableCharacterAsync()
    {
        if (SelectedAdminCharacter is null) return;
        var (ok, error) = await _adminApi.DisableCharacterAsync(SelectedAdminCharacter.Id).ConfigureAwait(true);
        AdminStatusText = ok ? $"Personagem {SelectedAdminCharacter.Name} desabilitado." : (error ?? "Falha");
        if (ok) await LoadAdminCharactersAsync().ConfigureAwait(true);
    }

    private async Task AdminRestoreCharacterAsync()
    {
        if (SelectedAdminCharacter is null) return;
        var (ok, error) = await _adminApi.RestoreCharacterAsync(SelectedAdminCharacter.Id).ConfigureAwait(true);
        AdminStatusText = ok ? $"Personagem {SelectedAdminCharacter.Name} restaurado." : (error ?? "Falha");
        if (ok) await LoadAdminCharactersAsync().ConfigureAwait(true);
    }

    private async Task AdminResetPositionAsync()
    {
        if (SelectedAdminCharacter is null) return;
        var (ok, error) = await _adminApi.ResetCharacterPositionAsync(SelectedAdminCharacter.Id).ConfigureAwait(true);
        AdminStatusText = ok ? $"Posição de {SelectedAdminCharacter.Name} resetada." : (error ?? "Falha");
    }

    private async Task AdminRevokeSessionAsync()
    {
        if (SelectedAdminSession is null) return;
        var (ok, error) = await _adminApi.RevokeSessionAsync(SelectedAdminSession.Id).ConfigureAwait(true);
        AdminStatusText = ok ? "Sessão revogada." : (error ?? "Falha");
        if (ok) await LoadSelectedUserSessionsAsync().ConfigureAwait(true);
    }

    private async Task AdminRevokeAllSessionsAsync()
    {
        if (SelectedAdminUser is null) return;
        var (ok, error) = await _adminApi.RevokeAllSessionsAsync(SelectedAdminUser.Id).ConfigureAwait(true);
        AdminStatusText = ok
            ? $"Todas as sessões de {SelectedAdminUser.Username} foram revogadas."
            : (error ?? "Falha");
        if (ok) await LoadSelectedUserSessionsAsync().ConfigureAwait(true);
    }

    private async Task AdminRevokePunishmentAsync()
    {
        if (SelectedAdminPunishment is null) return;
        var (ok, error) = await _adminApi.RevokePunishmentAsync(
            SelectedAdminPunishment.Id, AdminPunishReason).ConfigureAwait(true);
        AdminStatusText = ok ? "Punição revogada." : (error ?? "Falha");
        if (ok) await LoadSelectedUserPunishmentsAsync().ConfigureAwait(true);
    }

    private async Task AdminCreateReportAsync()
    {
        if (string.IsNullOrWhiteSpace(AdminReportReason) || AdminReportReason.Trim().Length < 3)
        {
            AdminStatusText = "Motivo da denúncia obrigatório (mín. 3).";
            return;
        }

        var (ok, error) = await _adminApi.CreateReportAsync(
            SelectedAdminUser?.Id, AdminReportReason.Trim(), null).ConfigureAwait(true);
        AdminStatusText = ok ? "Denúncia registrada." : (error ?? "Falha");
        if (ok)
        {
            AdminReportReason = string.Empty;
            await LoadAdminReportsAsync().ConfigureAwait(true);
        }
    }

    private async Task AdminUpdateReportAsync(string status)
    {
        if (SelectedAdminReport is null) return;
        var (ok, error) = await _adminApi.UpdateReportStatusAsync(SelectedAdminReport.Id, status).ConfigureAwait(true);
        AdminStatusText = ok ? $"Denúncia → {status}." : (error ?? "Falha");
        if (ok) await LoadAdminReportsAsync().ConfigureAwait(true);
    }

    private async Task AdminAssignRoleAsync()
    {
        if (SelectedAdminUser is null) return;
        var code = string.IsNullOrWhiteSpace(AdminAssignRoleCode)
            ? SelectedCatalogRole?.Code
            : AdminAssignRoleCode.Trim().ToUpperInvariant();
        if (string.IsNullOrWhiteSpace(code))
        {
            AdminStatusText = "Selecione ou digite uma role.";
            return;
        }

        string? token = null;
        if (string.Equals(code, "SUPERADMIN", StringComparison.OrdinalIgnoreCase))
        {
            if (string.IsNullOrWhiteSpace(AdminElevationPassword))
            {
                AdminStatusText = "SUPERADMIN exige senha (elevation).";
                return;
            }

            var (elev, elevErr) = await _adminApi.ElevateAsync(AdminElevationPassword).ConfigureAwait(true);
            if (elev is null)
            {
                AdminStatusText = elevErr ?? "Elevation falhou.";
                return;
            }

            token = elev;
            AdminElevationPassword = string.Empty;
        }

        var (ok, error) = await _adminApi.AssignRoleAsync(SelectedAdminUser.Id, code, null, token).ConfigureAwait(true);
        AdminStatusText = ok ? $"Role {code} atribuída a {SelectedAdminUser.Username}." : (error ?? "Falha");
        if (ok) await LoadSelectedUserRolesAsync().ConfigureAwait(true);
    }

    private async Task AdminRevokeRoleAsync()
    {
        if (SelectedAdminUser is null || SelectedAdminAccountRole is null) return;
        var (ok, error) = await _adminApi.RevokeRoleAsync(SelectedAdminUser.Id, SelectedAdminAccountRole.Id)
            .ConfigureAwait(true);
        AdminStatusText = ok ? $"Role {SelectedAdminAccountRole.RoleCode} revogada." : (error ?? "Falha");
        if (ok) await LoadSelectedUserRolesAsync().ConfigureAwait(true);
    }

    private async Task AdminToggleMaintenanceAsync()
    {
        if (string.IsNullOrWhiteSpace(AdminElevationPassword))
        {
            AdminStatusText = "Informe sua senha para alterar manutenção.";
            return;
        }

        var (token, elevErr) = await _adminApi.ElevateAsync(AdminElevationPassword).ConfigureAwait(true);
        if (token is null)
        {
            AdminStatusText = elevErr ?? "Elevation falhou.";
            return;
        }

        var enable = !AdminMaintenanceEnabled;
        var (ok, error) = await _adminApi.SetMaintenanceAsync(enable, null, token).ConfigureAwait(true);
        AdminElevationPassword = string.Empty;
        AdminStatusText = ok
            ? (enable ? "Manutenção ativada." : "Manutenção desligada.")
            : (error ?? "Falha");
        if (ok) await LoadAdminServersAsync().ConfigureAwait(true);
    }

    private async Task LoadAdminItemCatalogAsync()
    {
        var (items, error) = await _adminApi.SearchItemCatalogAsync(AdminItemSearchQuery, 200).ConfigureAwait(true);
        AdminItemCatalog.Clear();
        foreach (var item in items)
            AdminItemCatalog.Add(item);
        AdminStatusText = error ?? $"{items.Count} item(ns) no catálogo";
    }

    private async Task AdminGiveItemAsync()
    {
        if (!CanGiveItems)
        {
            AdminStatusText = "Sem permissão inventory.grant / inventory.adjust.";
            return;
        }

        if (SelectedAdminCharacter is null)
        {
            AdminStatusText = "Selecione um personagem.";
            return;
        }

        if (!TryParseFormId(AdminItemCustomFormId, out var baseId) && SelectedAdminItem is not null)
            baseId = SelectedAdminItem.BaseId;

        if (baseId <= 0)
        {
            AdminStatusText = "Escolha um item ou informe um Form ID (ex.: 0000000F).";
            return;
        }

        if (!int.TryParse(AdminItemQuantityText.Trim(), out var count) || count < 1)
        {
            AdminStatusText = "Quantidade inválida.";
            return;
        }

        if (count > 100_000)
        {
            AdminStatusText = "Quantidade máxima: 100000.";
            return;
        }

        var reason = AdminItemReason.Trim();
        if (reason.Length < 3)
        {
            AdminStatusText = InventoryUiHelpers.MapError("REASON_REQUIRED");
            return;
        }

        // Mesmo caminho da aba Inventário: Inventory Service + crows-inventory.
        var idempotencyKey = InventoryUiHelpers.NewIdempotencyKey(
            _auth.Account?.Id ?? Guid.Empty, SelectedAdminCharacter.Id, "grant");
        var (result, error) = await _adminApi.GrantInventoryItemAsync(
            SelectedAdminCharacter.Id,
            baseId,
            count,
            reason,
            idempotencyKey).ConfigureAwait(true);

        if (error is not null || result is null)
        {
            AdminStatusText = error ?? "Falha ao dar item.";
            return;
        }

        if (result.Status is "FAILED" or "REQUIRES_RECONCILIATION")
        {
            AdminStatusText =
                $"{InventoryUiHelpers.StatusLabel(result.Status)} · {InventoryUiHelpers.MapError(result.ErrorCode)} · tx {result.TransactionId}";
            return;
        }

        AdminStatusText =
            $"{InventoryUiHelpers.StatusLabel(result.Status)} · {count}x 0x{baseId:X8} → {SelectedAdminCharacter.Name} · tx {result.TransactionId}";
    }

    private static bool TryParseFormId(string? raw, out int baseId)
    {
        baseId = 0;
        if (string.IsNullOrWhiteSpace(raw))
            return false;

        var s = raw.Trim();
        if (s.StartsWith("0x", StringComparison.OrdinalIgnoreCase))
            s = s[2..];

        return int.TryParse(s, System.Globalization.NumberStyles.HexNumber, null, out baseId)
               || int.TryParse(s, out baseId);
    }
}
