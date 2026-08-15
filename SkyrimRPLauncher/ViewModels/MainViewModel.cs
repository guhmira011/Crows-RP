using System.Collections.ObjectModel;
using System.Diagnostics;
using System.IO;
using System.Windows;
using System.Windows.Input;
using Microsoft.Win32;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Models.Mods;
using SkyrimRPLauncher.Services;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.ViewModels;

public sealed partial class MainViewModel : ViewModelBase
{
    private readonly IConfigurationService _configuration;
    private readonly ISkyrimDetectionService _skyrimDetection;
    private readonly ISkyMpDetectionService _skyMpDetection;
    private readonly IGameLauncherService _gameLauncher;
    private readonly ILaunchProfileService _profileService;
    private readonly IServerStatusService _serverStatus;
    private readonly IConfigurationTestService _configurationTest;
    private readonly IClientInstallProbeService _installProbe;
    private readonly IAuthenticationService _auth;
    private readonly ICharacterService _characters;
    private readonly IGameTicketService _tickets;
    private readonly IClientProfileService _clientProfile;
    private readonly IOfficialClientPackageService _officialPackage;
    private readonly IDynamicClientConfigurationService _dynamicClientConfig;
    private readonly IApplicationUpdateService _updates;
    private readonly IAdminApiService _adminApi;
    private readonly IModSyncService _modSync;
    private readonly ILoggingService _logger;
    // Campos do painel admin: ver MainViewModel.Admin.cs
    private CancellationTokenSource? _updateDownloadCts;
    private ApplicationUpdateInfo? _availableUpdate;

    private string _skyrimPath = string.Empty;
    private string _skyrimStatusText = "Verificando instalação...";
    private string _statusDetail = string.Empty;
    private bool _isSkyrimReady;
    private bool _isSkyMpReady;
    private bool _isBusy;
    private bool _isSettingsOpen;
    private bool _isAuthOpen;
    private bool _isAuthenticated;
    private bool _isRegisterMode;
    private AuthPanelKind _authPanel = AuthPanelKind.Login;
    private string _accountStatusText = "—";
    private string _accountCreatedAtText = "—";
    private string _accountIdText = "—";
    private bool _rememberMe = true;
    private string _authUsername = string.Empty;
    private string _authPassword = string.Empty;
    private string _authEmail = string.Empty;
    private string _accountLabel = "Não autenticado";
    private Guid? _selectedCharacterId;
    private string _newCharacterName = string.Empty;
    private bool _isServerOnline;
    private string _serverStatusText = "—";
    private string _pingText = "—";
    private string _playersText = "—";
    private string _versionText = "0.1.0";
    private string _updateChannelText = UpdateChannels.Stable;
    private string _primaryActionLabel = "CONFIGURAR SKYMP";
    private bool _isPrimaryActionEnabled = true;
    private string? _userMessage;
    private bool _hasUserMessage;
    private bool _isErrorMessage;
    private string _testResultText = string.Empty;
    private bool _hasTestResult;
    private bool _isUpdatePromptVisible;
    private bool _isUpdateMandatory;
    private bool _isUpdateDownloading;
    private string _updatePromptTitle = string.Empty;
    private string _updatePromptMessage = string.Empty;
    private string _updateProgressText = string.Empty;
    private int _updateProgressPercent;
    private bool _isUpdateBlocking;
    private string _settingsUpdateChannel = UpdateChannels.Stable;

    // Settings fields (bound two-way)
    private string _settingsClientPath = string.Empty;
    private string _settingsExecutable = string.Empty;
    private string _settingsArguments = string.Empty;
    private string _settingsServerAddress = ProductionEndpoints.ServerAddress;
    private string _settingsServerPort = ProductionEndpoints.ServerPort.ToString();
    private string _settingsApiBaseUrl = ProductionEndpoints.ApiBaseUrl;

    public MainViewModel(
        IConfigurationService configuration,
        ISkyrimDetectionService skyrimDetection,
        ISkyMpDetectionService skyMpDetection,
        IGameLauncherService gameLauncher,
        ILaunchProfileService profileService,
        IServerStatusService serverStatus,
        IConfigurationTestService configurationTest,
        IClientInstallProbeService installProbe,
        IAuthenticationService auth,
        ICharacterService characters,
        IGameTicketService tickets,
        IClientProfileService clientProfile,
        IOfficialClientPackageService officialPackage,
        IDynamicClientConfigurationService dynamicClientConfig,
        IApplicationUpdateService updates,
        IAdminApiService adminApi,
        IModSyncService modSync,
        ILoggingService logger)
    {
        _configuration = configuration;
        _skyrimDetection = skyrimDetection;
        _skyMpDetection = skyMpDetection;
        _gameLauncher = gameLauncher;
        _profileService = profileService;
        _serverStatus = serverStatus;
        _configurationTest = configurationTest;
        _installProbe = installProbe;
        _auth = auth;
        _characters = characters;
        _tickets = tickets;
        _clientProfile = clientProfile;
        _officialPackage = officialPackage;
        _dynamicClientConfig = dynamicClientConfig;
        _updates = updates;
        _adminApi = adminApi;
        _modSync = modSync;
        _logger = logger;

        Characters = new ObservableCollection<CharacterSummary>();
        InitAdminCollections();
        InitInventoryCollections();

        PrimaryActionCommand = new AsyncRelayCommand(ExecutePrimaryActionAsync, () => !IsBusy && IsPrimaryActionEnabled);
        BrowseSkyrimCommand = new AsyncRelayCommand(BrowseSkyrimAsync, () => !IsBusy);
        RefreshServerStatusCommand = new AsyncRelayCommand(RefreshServerStatusAsync, () => !IsBusy);
        OpenSettingsCommand = new RelayCommand(() => OpenSettings());
        CloseSettingsCommand = new RelayCommand(() =>
        {
            IsSettingsOpen = false;
            ClearMessage();
        });
        BrowseSkyMpClientCommand = new AsyncRelayCommand(BrowseSkyMpClientAsync, () => !IsBusy);
        BrowseSkyMpExecutableCommand = new AsyncRelayCommand(BrowseSkyMpExecutableAsync, () => !IsBusy);
        SaveSettingsCommand = new AsyncRelayCommand(SaveSettingsAsync, () => !IsBusy);
        TestConfigurationCommand = new AsyncRelayCommand(TestConfigurationAsync, () => !IsBusy);
        RunInstallProbeCommand = new AsyncRelayCommand(RunInstallProbeAsync, () => !IsBusy);
        OpenInstallProbeReportCommand = new RelayCommand(OpenInstallProbeReport);
        DismissMessageCommand = new RelayCommand(ClearMessage);
        OpenAccountCommand = new RelayCommand(OpenAccount);
        InitAdminCommands();
        InitInventoryCommands();
        InitModsCommands();
        OpenCharactersCommand = new RelayCommand(OpenCharacters);
        CloseAuthCommand = new RelayCommand(CloseAuth);
        ShowLoginFormCommand = new RelayCommand(() => IsRegisterMode = false);
        ShowRegisterFormCommand = new RelayCommand(() => IsRegisterMode = true);
        LoginCommand = new AsyncRelayCommand(LoginAsync, () => !IsBusy);
        RegisterCommand = new AsyncRelayCommand(RegisterAsync, () => !IsBusy);
        LogoutCommand = new AsyncRelayCommand(LogoutAsync, () => !IsBusy);
        RefreshCharactersCommand = new AsyncRelayCommand(RefreshCharactersAsync, () => !IsBusy && IsAuthenticated);
        CreateCharacterCommand = new AsyncRelayCommand(CreateCharacterAsync, () => !IsBusy && IsAuthenticated);
        SelectCharacterCommand = new AsyncRelayCommand(SelectCharacterAsync, () => !IsBusy && IsAuthenticated && SelectedCharacterId.HasValue);
        UpdateNowCommand = new AsyncRelayCommand(UpdateNowAsync, () => !IsUpdateDownloading);
        UpdateLaterCommand = new RelayCommand(DismissOptionalUpdate, () => !IsUpdateMandatory && !IsUpdateDownloading);
        CancelUpdateDownloadCommand = new RelayCommand(CancelUpdateDownload, () => IsUpdateDownloading);
    }

    public ObservableCollection<CharacterSummary> Characters { get; }

    public ICommand PrimaryActionCommand { get; }
    public ICommand BrowseSkyrimCommand { get; }
    public ICommand RefreshServerStatusCommand { get; }
    public ICommand OpenSettingsCommand { get; }
    public ICommand CloseSettingsCommand { get; }
    public ICommand BrowseSkyMpClientCommand { get; }
    public ICommand BrowseSkyMpExecutableCommand { get; }
    public ICommand SaveSettingsCommand { get; }
    public ICommand TestConfigurationCommand { get; }
    public ICommand RunInstallProbeCommand { get; }
    public ICommand OpenInstallProbeReportCommand { get; }
    public ICommand DismissMessageCommand { get; }
    public ICommand OpenAccountCommand { get; }
    public ICommand OpenCharactersCommand { get; }
    public ICommand CloseAuthCommand { get; }
    public ICommand ShowLoginFormCommand { get; }
    public ICommand ShowRegisterFormCommand { get; }
    public ICommand LoginCommand { get; }
    public ICommand RegisterCommand { get; }
    public ICommand LogoutCommand { get; }
    public ICommand RefreshCharactersCommand { get; }
    public ICommand CreateCharacterCommand { get; }
    public ICommand SelectCharacterCommand { get; }
    public ICommand UpdateNowCommand { get; }
    public ICommand UpdateLaterCommand { get; }
    public ICommand CancelUpdateDownloadCommand { get; }

    public string Title => "SKYRIM RP";
    public string Tagline => "O norte espera. Sua lenda começa agora.";
    public bool AllowChannelSelection => _configuration.Config.AllowChannelSelection;

    public string SkyrimPath
    {
        get => _skyrimPath;
        private set => SetProperty(ref _skyrimPath, value);
    }

    public string SkyrimStatusText
    {
        get => _skyrimStatusText;
        private set => SetProperty(ref _skyrimStatusText, value);
    }

    public string StatusDetail
    {
        get => _statusDetail;
        private set => SetProperty(ref _statusDetail, value);
    }

    public bool IsSkyrimReady
    {
        get => _isSkyrimReady;
        private set
        {
            if (SetProperty(ref _isSkyrimReady, value))
                UpdatePrimaryActionState();
        }
    }

    public bool IsSkyMpReady
    {
        get => _isSkyMpReady;
        private set
        {
            if (SetProperty(ref _isSkyMpReady, value))
                UpdatePrimaryActionState();
        }
    }

    /// <summary>Campos de path SkyMP só em DeveloperMode.</summary>
    public bool IsDeveloperMode => _configuration.Config.DeveloperMode;

    public bool IsBusy
    {
        get => _isBusy;
        private set
        {
            if (SetProperty(ref _isBusy, value))
                RaiseBusyCommands();
        }
    }

    public bool IsSettingsOpen
    {
        get => _isSettingsOpen;
        private set
        {
            if (SetProperty(ref _isSettingsOpen, value))
                NotifyToastPlacement();
        }
    }

    public bool IsAuthOpen
    {
        get => _isAuthOpen;
        private set
        {
            if (SetProperty(ref _isAuthOpen, value))
            {
                NotifyAuthPanelProps();
                NotifyToastPlacement();
            }
        }
    }

    /// <summary>Toast na home — só quando nenhum modal está aberto.</summary>
    public bool IsHomeToastVisible => HasUserMessage && !IsAuthOpen && !IsSettingsOpen;

    /// <summary>Toast dentro do modal de conta.</summary>
    public bool IsAuthToastVisible => HasUserMessage && IsAuthOpen;

    /// <summary>Toast dentro do modal de configurações.</summary>
    public bool IsSettingsToastVisible => HasUserMessage && IsSettingsOpen;

    public AuthPanelKind AuthPanel
    {
        get => _authPanel;
        private set
        {
            if (SetProperty(ref _authPanel, value))
                NotifyAuthPanelProps();
        }
    }

    public bool IsLoginPanelVisible => IsAuthOpen && AuthPanel == AuthPanelKind.Login;
    public bool IsAccountPanelVisible => IsAuthOpen && AuthPanel == AuthPanelKind.Account && IsAuthenticated;
    public bool IsCharactersPanelVisible => IsAuthOpen && AuthPanel == AuthPanelKind.Characters && IsAuthenticated;

    public bool IsRegisterMode
    {
        get => _isRegisterMode;
        private set
        {
            if (SetProperty(ref _isRegisterMode, value))
                NotifyAuthPanelProps();
        }
    }

    public string AuthPanelTitle => AuthPanel switch
    {
        AuthPanelKind.Account => "MINHA CONTA",
        AuthPanelKind.Characters => "PERSONAGENS",
        _ => IsRegisterMode ? "CRIAR CONTA" : "ENTRAR"
    };

    public string AuthPanelSubtitle => AuthPanel switch
    {
        AuthPanelKind.Account => "Dados da sua conta no Skyrim RP.",
        AuthPanelKind.Characters => $"Olá, {AccountLabel}. Escolha ou gerencie seus personagens.",
        _ => IsRegisterMode
            ? "Preencha os dados para criar sua conta."
            : "Acesse sua conta para continuar."
    };

    public string AccountStatusText
    {
        get => _accountStatusText;
        private set => SetProperty(ref _accountStatusText, value);
    }

    public string AccountCreatedAtText
    {
        get => _accountCreatedAtText;
        private set => SetProperty(ref _accountCreatedAtText, value);
    }

    public string AccountIdText
    {
        get => _accountIdText;
        private set => SetProperty(ref _accountIdText, value);
    }

    public string SelectedCharacterDetailText
    {
        get
        {
            if (SelectedCharacterId is not Guid id)
                return "Selecione um personagem para ver os detalhes.";

            var c = Characters.FirstOrDefault(x => x.Id == id);
            if (c is null)
                return "Selecione um personagem para ver os detalhes.";

            var last = c.LastPlayedAt.HasValue
                ? c.LastPlayedAt.Value.ToLocalTime().ToString("dd/MM/yyyy HH:mm")
                : "nunca";
            return $"Slot {c.SlotNumber} · Status: {c.Status} · Último jogo: {last}";
        }
    }

    public bool IsAuthenticated
    {
        get => _isAuthenticated;
        private set
        {
            if (SetProperty(ref _isAuthenticated, value))
            {
                OnPropertyChanged(nameof(AuthStatusSummary));
                NotifyAuthPanelProps();
                UpdatePrimaryActionState();
            }
        }
    }

    public bool RememberMe
    {
        get => _rememberMe;
        set => SetProperty(ref _rememberMe, value);
    }

    public string AuthUsername
    {
        get => _authUsername;
        set => SetProperty(ref _authUsername, value);
    }

    public string AuthPassword
    {
        get => _authPassword;
        set => SetProperty(ref _authPassword, value);
    }

    public string AuthEmail
    {
        get => _authEmail;
        set => SetProperty(ref _authEmail, value);
    }

    public string AccountLabel
    {
        get => _accountLabel;
        private set
        {
            if (SetProperty(ref _accountLabel, value))
                OnPropertyChanged(nameof(AuthStatusSummary));
        }
    }

    public Guid? SelectedCharacterId
    {
        get => _selectedCharacterId;
        set
        {
            if (SetProperty(ref _selectedCharacterId, value))
            {
                OnPropertyChanged(nameof(SelectedCharacterLabel));
                OnPropertyChanged(nameof(SelectedCharacterDetailText));
                UpdatePrimaryActionState();
            }
        }
    }

    public string SelectedCharacterLabel
    {
        get
        {
            if (SelectedCharacterId is not Guid id)
                return "Nenhum selecionado";

            var character = Characters.FirstOrDefault(c => c.Id == id);
            return character is null
                ? "Nenhum selecionado"
                : $"{character.Name} · slot {character.SlotNumber}";
        }
    }

    public string AuthStatusSummary =>
        IsAuthenticated
            ? $"Conectado como {AccountLabel}"
            : "Faça login ou crie uma conta para jogar.";

    private void OpenAccount()
    {
        ClearMessage();
        IsRegisterMode = false;
        if (!IsAuthenticated)
        {
            AuthPanel = AuthPanelKind.Login;
            IsAuthOpen = true;
            return;
        }

        AuthPanel = AuthPanelKind.Account;
        IsAuthOpen = true;
        _ = LoadAccountProfileAsync();
    }

    private void OpenCharacters()
    {
        ClearMessage();
        IsRegisterMode = false;
        if (!IsAuthenticated)
        {
            AuthPanel = AuthPanelKind.Login;
            IsAuthOpen = true;
            ShowMessage("Faça login para ver seus personagens.", isError: false);
            return;
        }

        AuthPanel = AuthPanelKind.Characters;
        IsAuthOpen = true;
        _ = RefreshCharactersAsync();
    }

    private void CloseAuth()
    {
        IsAuthOpen = false;
        IsRegisterMode = false;
        AuthPanel = AuthPanelKind.Login;
        ClearMessage();
    }

    private void NotifyAuthPanelProps()
    {
        OnPropertyChanged(nameof(IsLoginPanelVisible));
        OnPropertyChanged(nameof(IsAccountPanelVisible));
        OnPropertyChanged(nameof(IsCharactersPanelVisible));
        OnPropertyChanged(nameof(AuthPanelTitle));
        OnPropertyChanged(nameof(AuthPanelSubtitle));
    }

    private async Task LoadAccountProfileAsync()
    {
        try
        {
            var profile = await _auth.FetchProfileAsync().ConfigureAwait(true);
            if (profile is null)
                return;

            AccountLabel = profile.Username;
            AccountStatusText = profile.Status;
            AccountIdText = profile.Id.ToString();
            AccountCreatedAtText = profile.CreatedAt.HasValue
                ? profile.CreatedAt.Value.ToLocalTime().ToString("dd/MM/yyyy HH:mm")
                : "—";
            NotifyAdminPermissionProps();
        }
        catch (Exception ex)
        {
            _logger.Warning($"Falha ao carregar perfil: {ex.Message}");
            ShowMessage("Não foi possível carregar os dados da conta.", isError: true);
        }
    }

    public string NewCharacterName
    {
        get => _newCharacterName;
        set => SetProperty(ref _newCharacterName, value);
    }

    public bool IsServerOnline
    {
        get => _isServerOnline;
        private set
        {
            if (SetProperty(ref _isServerOnline, value))
                UpdatePrimaryActionState();
        }
    }

    public string ServerStatusText
    {
        get => _serverStatusText;
        private set => SetProperty(ref _serverStatusText, value);
    }


    public string PingText
    {
        get => _pingText;
        private set => SetProperty(ref _pingText, value);
    }

    public string PlayersText
    {
        get => _playersText;
        private set => SetProperty(ref _playersText, value);
    }

    public string VersionText
    {
        get => _versionText;
        private set => SetProperty(ref _versionText, value);
    }

    public string UpdateChannelText
    {
        get => _updateChannelText;
        private set => SetProperty(ref _updateChannelText, value);
    }

    public bool IsUpdatePromptVisible
    {
        get => _isUpdatePromptVisible;
        private set => SetProperty(ref _isUpdatePromptVisible, value);
    }

    public bool IsUpdateMandatory
    {
        get => _isUpdateMandatory;
        private set => SetProperty(ref _isUpdateMandatory, value);
    }

    public bool IsUpdateDownloading
    {
        get => _isUpdateDownloading;
        private set
        {
            if (SetProperty(ref _isUpdateDownloading, value))
            {
                (UpdateNowCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
                (UpdateLaterCommand as RelayCommand)?.RaiseCanExecuteChanged();
                (CancelUpdateDownloadCommand as RelayCommand)?.RaiseCanExecuteChanged();
            }
        }
    }

    public string UpdatePromptTitle
    {
        get => _updatePromptTitle;
        private set => SetProperty(ref _updatePromptTitle, value);
    }

    public string UpdatePromptMessage
    {
        get => _updatePromptMessage;
        private set => SetProperty(ref _updatePromptMessage, value);
    }

    public string UpdateProgressText
    {
        get => _updateProgressText;
        private set => SetProperty(ref _updateProgressText, value);
    }

    public int UpdateProgressPercent
    {
        get => _updateProgressPercent;
        private set => SetProperty(ref _updateProgressPercent, value);
    }

    public bool IsUpdateBlocking
    {
        get => _isUpdateBlocking;
        private set
        {
            if (SetProperty(ref _isUpdateBlocking, value))
                UpdatePrimaryActionState();
        }
    }

    public string SettingsUpdateChannel
    {
        get => _settingsUpdateChannel;
        set => SetProperty(ref _settingsUpdateChannel, value);
    }

    public string PrimaryActionLabel
    {
        get => _primaryActionLabel;
        private set => SetProperty(ref _primaryActionLabel, value);
    }

    public bool IsPrimaryActionEnabled
    {
        get => _isPrimaryActionEnabled;
        private set
        {
            if (SetProperty(ref _isPrimaryActionEnabled, value))
                (PrimaryActionCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
        }
    }

    public string? UserMessage
    {
        get => _userMessage;
        private set
        {
            if (SetProperty(ref _userMessage, value))
                HasUserMessage = !string.IsNullOrWhiteSpace(value);
        }
    }

    public bool HasUserMessage
    {
        get => _hasUserMessage;
        private set => SetProperty(ref _hasUserMessage, value);
    }

    public bool IsErrorMessage
    {
        get => _isErrorMessage;
        private set => SetProperty(ref _isErrorMessage, value);
    }

    public string SettingsClientPath
    {
        get => _settingsClientPath;
        set => SetProperty(ref _settingsClientPath, value);
    }

    public string SettingsExecutable
    {
        get => _settingsExecutable;
        set => SetProperty(ref _settingsExecutable, value);
    }

    public string SettingsArguments
    {
        get => _settingsArguments;
        set => SetProperty(ref _settingsArguments, value);
    }

    public string SettingsServerAddress
    {
        get => _settingsServerAddress;
        set => SetProperty(ref _settingsServerAddress, value);
    }

    public string SettingsServerPort
    {
        get => _settingsServerPort;
        set => SetProperty(ref _settingsServerPort, value);
    }

    public string SettingsApiBaseUrl
    {
        get => _settingsApiBaseUrl;
        set => SetProperty(ref _settingsApiBaseUrl, value);
    }

    public string TestResultText
    {
        get => _testResultText;
        private set => SetProperty(ref _testResultText, value);
    }

    public bool HasTestResult
    {
        get => _hasTestResult;
        private set => SetProperty(ref _hasTestResult, value);
    }

    public async Task InitializeAsync()
    {
        try
        {
            IsBusy = true;
            _logger.Info("Launcher iniciado");

            await _configuration.LoadAsync().ConfigureAwait(true);
            var config = _configuration.Config;

            var installed = _updates.InstalledVersion;
            _configuration.Apply(c => c.LauncherVersion = installed);
            await _configuration.SaveAsync().ConfigureAwait(true);

            VersionText = $"Versão instalada: {installed}";
            UpdateChannelText = $"Canal: {UpdateChannels.Normalize(config.UpdateChannel)}";

            // Launcher só inicia SkyMP — nunca Vanilla.
            if (!string.Equals(config.LaunchMode, LaunchModes.SkyMp, StringComparison.OrdinalIgnoreCase))
            {
                _configuration.Apply(c => c.LaunchMode = LaunchModes.SkyMp);
                await _configuration.SaveAsync().ConfigureAwait(true);
            }

            LoadSettingsFromConfig();
            OnPropertyChanged(nameof(IsDeveloperMode));
            await ResolveSkyrimPathAsync().ConfigureAwait(true);
            await ResolveSkyMpAsync().ConfigureAwait(true);
            await RefreshServerStatusAsync().ConfigureAwait(true);

            try
            {
                if (await _auth.TryRestoreSessionAsync().ConfigureAwait(true))
                {
                    IsAuthenticated = true;
                    AccountLabel = _auth.Account?.Username ?? "Autenticado";
                    await LoadAccountProfileAsync().ConfigureAwait(true);
                    await RefreshCharactersAsync().ConfigureAwait(true);
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"Falha ao restaurar sessão: {ex.Message}");
            }

            UpdatePrimaryActionState();

            // Pacote oficial + updates em segundo plano
            _ = EnsureOfficialPackageInBackgroundAsync();
            _ = CheckForUpdatesInBackgroundAsync();
        }
        catch (Exception ex)
        {
            _logger.Error("Falha na inicialização do launcher.", ex);
            ShowMessage("Não foi possível inicializar o launcher corretamente.", isError: true);
        }
        finally
        {
            IsBusy = false;
        }
    }

    private void LoadSettingsFromConfig()
    {
        var c = _configuration.Config;
        SettingsClientPath = c.SkyMpClientPath;
        SettingsExecutable = c.SkyMpExecutable;
        SettingsArguments = c.SkyMpArguments;
        SettingsServerAddress = ProductionEndpoints.ServerAddress;
        SettingsServerPort = ProductionEndpoints.ServerPort.ToString();
        SettingsApiBaseUrl = ProductionEndpoints.ApiBaseUrl;
        SettingsUpdateChannel = UpdateChannels.Normalize(c.UpdateChannel);
        OnPropertyChanged(nameof(AllowChannelSelection));
    }

    private async Task ResolveSkyrimPathAsync()
    {
        var savedPath = _configuration.Config.SkyrimPath;

        if (!string.IsNullOrWhiteSpace(savedPath))
        {
            var validated = _skyrimDetection.ValidatePath(savedPath);
            if (validated is not null)
            {
                ApplySkyrimInstall(validated.InstallPath, "Skyrim detectado", "Instalação salva anteriormente.");
                return;
            }

            _logger.Warning("Caminho salvo do Skyrim é inválido.");
        }

        var detected = await _skyrimDetection.DetectAsync().ConfigureAwait(true);
        if (detected is not null)
        {
            _configuration.UpdateSkyrimPath(detected.InstallPath);
            try
            {
                await _configuration.SaveAsync().ConfigureAwait(true);
            }
            catch
            {
                ShowMessage("Skyrim encontrado, mas não foi possível salvar a configuração.", isError: true);
            }

            ApplySkyrimInstall(detected.InstallPath, "Skyrim detectado", "Localizado automaticamente via Steam.");
            return;
        }

        _logger.Info("Skyrim não encontrado");
        ApplySkyrimMissing();
    }

    private async Task ResolveSkyMpAsync()
    {
        // Produção: SKSE vem no pacote oficial e é instalado no JOGAR se ausente.
        if (!_configuration.Config.DeveloperMode)
        {
            IsSkyMpReady = IsSkyrimReady;
            if (IsSkyrimReady)
            {
                var skyrim = _configuration.Config.SkyrimPath;
                var skse = Path.Combine(skyrim, "skse64_loader.exe");
                _configuration.Apply(c =>
                {
                    c.SkyMpExecutable = File.Exists(skse) ? skse : Path.Combine(skyrim, "skse64_loader.exe");
                    c.SkyMpWorkingDirectory = skyrim;
                });
            }

            await Task.CompletedTask.ConfigureAwait(true);
            return;
        }

        var config = _configuration.Config;
        var validated = _skyMpDetection.Validate(
            config.SkyMpClientPath,
            config.SkyMpExecutable,
            string.IsNullOrWhiteSpace(config.SkyMpWorkingDirectory) ? null : config.SkyMpWorkingDirectory);

        if (validated.IsValid)
        {
            IsSkyMpReady = true;
            StatusDetail = string.IsNullOrWhiteSpace(StatusDetail)
                ? "Cliente SkyMP configurado."
                : StatusDetail;
            return;
        }

        var candidates = await _skyMpDetection.DetectCandidatesAsync().ConfigureAwait(true);
        var best = candidates.FirstOrDefault(c => c.IsValid);
        if (best is null)
        {
            // Dev: ainda pode jogar se Skyrim+SKSE existirem e pacote oficial for baixado
            if (IsSkyrimReady && File.Exists(Path.Combine(_configuration.Config.SkyrimPath, "skse64_loader.exe")))
            {
                IsSkyMpReady = true;
                return;
            }

            IsSkyMpReady = false;
            return;
        }

        _configuration.Apply(c =>
        {
            c.SkyMpClientPath = best.ClientPath;
            c.SkyMpExecutable = best.ExecutablePath ?? string.Empty;
            c.SkyMpWorkingDirectory = Path.GetDirectoryName(best.ExecutablePath) ?? best.ClientPath;
        });

        try
        {
            await _configuration.SaveAsync().ConfigureAwait(true);
            LoadSettingsFromConfig();
            IsSkyMpReady = true;
            _logger.Info("Cliente SkyMP detectado automaticamente.");
        }
        catch (Exception ex)
        {
            _logger.Error("Falha ao salvar cliente SkyMP detectado.", ex);
            IsSkyMpReady = false;
        }
    }

    private async Task EnsureOfficialPackageInBackgroundAsync()
    {
        try
        {
            ShowMessage("Verificando cliente oficial do Crows RP…", isError: false);
            var result = await _officialPackage.EnsureOfficialPackageAsync().ConfigureAwait(true);
            if (result.Success)
            {
                if (result.Downloaded)
                    ShowMessage("Cliente oficial baixado e validado.", isError: false);
                else
                    ClearMessage();
                _logger.Info(
                    $"Pacote oficial pronto version={result.PackageVersion ?? "?"} downloaded={result.Downloaded}");
            }
            else
            {
                _logger.Warning("EnsureOfficialPackage (startup): " + result.Message);
                // Não bloqueia UI — JOGAR tentará de novo
                ClearMessage();
            }
        }
        catch (Exception ex)
        {
            _logger.Warning($"EnsureOfficialPackage background: {ex.Message}");
        }
    }

    private async Task ExecutePrimaryActionAsync()
    {
        if (!IsSkyrimReady)
        {
            await BrowseSkyrimAsync().ConfigureAwait(true);
            return;
        }

        if (!IsSkyMpReady)
        {
            if (IsDeveloperMode)
                OpenSettings();
            else
                ShowMessage("Localize a pasta do Skyrim Special Edition para continuar.", isError: true);
            return;
        }

        if (!IsAuthenticated)
        {
            OpenAccount();
            return;
        }

        if (!SelectedCharacterId.HasValue)
        {
            OpenCharacters();
            ShowMessage("Selecione um personagem antes de jogar.", isError: true);
            return;
        }

        if (!IsServerOnline)
        {
            ShowMessage(
                "Não foi possível conectar ao servidor. Tente novamente em instantes.",
                isError: true);
            return;
        }

        await LaunchSelectedAsync().ConfigureAwait(true);
    }

    private static readonly string[] RequiredBaseSkyrimScripts =
    {
        "Cell.pex", "ColorForm.pex", "Enchantment.pex", "Form.pex",
        "HeadPart.pex", "ObjectReference.pex", "Potion.pex", "Race.pex",
    };

    private const string SkyrimSeSteamAppId = "489830";

    private static List<string> FindMissingBaseSkyrimScripts(string skyrimPath)
    {
        var missing = new List<string>();
        var scriptsDir = Path.Combine(skyrimPath, "Data", "Scripts");
        foreach (var script in RequiredBaseSkyrimScripts)
        {
            if (!File.Exists(Path.Combine(scriptsDir, script)))
            {
                missing.Add(script);
            }
        }
        return missing;
    }

    private void TryTriggerSteamVerify()
    {
        try
        {
            Process.Start(new ProcessStartInfo($"steam://validate/{SkyrimSeSteamAppId}")
            {
                UseShellExecute = true,
            });
        }
        catch (Exception ex)
        {
            _logger.Warning("Não foi possível disparar steam://validate: " + ex.Message);
        }
    }

    private async Task LaunchSelectedAsync()
    {
        ClearMessage();
        IsBusy = true;

        try
        {
            var skyrimPath = _configuration.Config.SkyrimPath;
            if (string.IsNullOrWhiteSpace(skyrimPath) || !Directory.Exists(skyrimPath))
            {
                ShowMessage("Pasta do Skyrim inválida.", isError: true);
                return;
            }

            // 0) Scripts base do Skyrim (não distribuídos por nós) — se faltarem, o
            // jogo não puxa pro multiplayer (fica preso no menu principal). Detecta e
            // tenta reparo automático via Steam antes de deixar o jogador prosseguir.
            var missingBaseScripts = FindMissingBaseSkyrimScripts(skyrimPath);
            if (missingBaseScripts.Count > 0)
            {
                _logger.Warning(
                    "Scripts base do Skyrim ausentes/corrompidos: " + string.Join(", ", missingBaseScripts));
                TryTriggerSteamVerify();
                ShowMessage(
                    "Faltam arquivos base do Skyrim (" + string.Join(", ", missingBaseScripts) +
                    "). Disparamos a verificação de integridade do Steam — aguarde ela terminar e tente novamente.",
                    isError: true);
                return;
            }

            // 1–2) Pacote oficial (inclui SKSE) + reparo na pasta do Skyrim
            ShowMessage("Baixando cliente oficial do Crows RP…", isError: false);
            var pkg = await _officialPackage.EnsureOfficialPackageAsync().ConfigureAwait(true);
            if (!pkg.Success)
            {
                ShowMessage(
                    "Não foi possível obter o cliente oficial. Verifique a conexão e tente novamente.",
                    isError: true);
                _logger.Warning("JOGAR bloqueado: pacote oficial — " + string.Join("; ", pkg.Errors.Take(3)));
                return;
            }

            ShowMessage("Preparando cliente Crows RP…", isError: false);
            var prepare = await _clientProfile.EnsureReadyAsync(skyrimPath).ConfigureAwait(true);
            if (!prepare.Success)
            {
                var detail = prepare.Errors.Count > 0
                    ? $" ({prepare.Errors[0]})"
                    : string.Empty;
                if (detail.Contains("skymp5-client-settings", StringComparison.OrdinalIgnoreCase))
                    detail = string.Empty;
                ShowMessage(
                    (prepare.Message ?? "Preparação do cliente falhou.") + detail,
                    isError: true);
                _logger.Warning(
                    $"JOGAR bloqueado: preparação estática falhou. repaired={prepare.RepairedCount} " +
                    $"quarantined={prepare.QuarantinedCount} errors={prepare.Errors.Count}");
                return;
            }

            // SKSE + Address Library devem ter sido copiados do pacote oficial
            var skse = Path.Combine(skyrimPath, "skse64_loader.exe");
            var skseDll = Path.Combine(skyrimPath, "skse64_1_6_1170.dll");
            var addressLib = Path.Combine(
                skyrimPath, "Data", "SKSE", "Plugins", "versionlib-1-6-1170-0.bin");
            if (!File.Exists(skse) || !File.Exists(skseDll))
            {
                ShowMessage(
                    "Não foi possível instalar o SKSE na pasta do Skyrim. Tente novamente.",
                    isError: true);
                _logger.Warning(
                    $"JOGAR bloqueado: SKSE ausente após prepare. loader={File.Exists(skse)} dll={File.Exists(skseDll)}");
                return;
            }

            if (!File.Exists(addressLib))
            {
                ShowMessage(
                    "Não foi possível instalar o Address Library na pasta do Skyrim. Tente novamente.",
                    isError: true);
                _logger.Warning("JOGAR bloqueado: Address Library (versionlib-1-6-1170-0.bin) ausente após prepare.");
                return;
            }

            if (prepare.RepairedCount > 0)
                _logger.Info($"Arquivos reparados/instalados (incl. SKSE se faltava): {prepare.RepairedCount}");

            // 2b) Mod Sync obrigatório
            ShowMessage("Preparando mods…", isError: false);
            var modsProgress = new Progress<ModSyncProgress>(p =>
            {
                if (!string.IsNullOrWhiteSpace(p.Message))
                    ShowMessage(p.Message, isError: p.State == ModSyncUiState.Error);
                ApplyModsProgress(p);
            });
            var mods = await _modSync.EnsureModsReadyAsync(skyrimPath, modsProgress).ConfigureAwait(true);
            ApplyModsResult(mods);
            if (!mods.Success)
            {
                ShowMessage(mods.Message, isError: true);
                _logger.Warning("JOGAR bloqueado: Mod Sync — " + string.Join("; ", mods.Errors.Take(3)));
                return;
            }

            if (SelectedCharacterId.HasValue)
                await _characters.SelectAsync(SelectedCharacterId.Value).ConfigureAwait(true);

            // 3) GameTicket + endpoint
            var ticket = await _tickets.IssueAsync().ConfigureAwait(true);
            if (!NetworkValidation.IsValidHost(ticket.ServerAddress) ||
                !NetworkValidation.IsValidPort(ticket.ServerPort))
            {
                ShowMessage("Endereço ou porta do servidor inválidos.", isError: true);
                _logger.Warning("JOGAR bloqueado: ticket com endpoint inválido.");
                return;
            }

            // 4) Dinâmicos
            ShowMessage("Aplicando configuração do Crows RP…", isError: false);
            var dyn = await _dynamicClientConfig
                .WriteSkyMpClientSettingsAsync(skyrimPath, ticket)
                .ConfigureAwait(true);
            if (!dyn.Success)
            {
                ShowMessage("Não foi possível criar a configuração do cliente.", isError: true);
                _logger.Warning(
                    $"JOGAR bloqueado: settings dinâmico falhou. errors={dyn.Errors.Count} " +
                    $"quarantine={dyn.QuarantinePath ?? "(none)"}");
                return;
            }

            // 5) auth-data
            _tickets.WriteProvisionalTicketFiles(ticket, skyrimPath);

            var settingsPath = Path.Combine(
                skyrimPath, "Data", "Platform", "Plugins", "skymp5-client-settings.txt");
            var settingsOk = await _dynamicClientConfig
                .ValidateSkyMpClientSettingsAsync(settingsPath, ticket)
                .ConfigureAwait(true);
            if (!settingsOk.Success)
            {
                ShowMessage("Não foi possível criar a configuração do cliente.", isError: true);
                return;
            }

            var authData = Path.Combine(
                skyrimPath, "Data", "Platform", "PluginsNoLoad", "auth-data-no-load.js");
            if (!File.Exists(authData) || !ValidateAuthDataNoLoad(authData, ticket))
            {
                ShowMessage("Não foi possível criar a configuração do cliente.", isError: true);
                return;
            }

            // 6) Revalidar dinâmicos (prepare já rodou antes)
            settingsOk = await _dynamicClientConfig
                .ValidateSkyMpClientSettingsAsync(settingsPath, ticket)
                .ConfigureAwait(true);
            if (!settingsOk.Success)
            {
                ShowMessage("Não foi possível criar a configuração do cliente.", isError: true);
                return;
            }

            _logger.Info(
                $"Cliente pronto: repaired={prepare.RepairedCount} identical={prepare.IdenticalCount} " +
                $"quarantine={prepare.QuarantineDirectory ?? "(none)"} " +
                $"settingsAddress={dyn.AppliedServerAddress}:{dyn.AppliedServerPort}");

            // 7) SKSE
            _configuration.Apply(c =>
            {
                c.SkyMpExecutable = skse;
                c.SkyMpWorkingDirectory = skyrimPath;
            });
            var profile = _profileService.CreateSkyMpProfile(_configuration.Config);
            var result = await _gameLauncher.LaunchAsync(profile).ConfigureAwait(true);
            if (!result.Success)
            {
                ShowMessage(result.ErrorMessage ?? "Não foi possível iniciar.", isError: true);
                return;
            }

            ShowMessage("Configuração do cliente atualizada.", isError: false);
        }
        catch (Exception ex)
        {
            _logger.Error("Erro inesperado ao iniciar.", ex);
            ShowMessage("Ocorreu um erro ao iniciar. Consulte os logs.", isError: true);
        }
        finally
        {
            IsBusy = false;
        }
    }

    /// <summary>
    /// Valida auth-data sem logar session/ticket.
    /// Formato stock: //{"session":"...","masterApiId":0,...}
    /// </summary>
    private static bool ValidateAuthDataNoLoad(string path, GameConnectionTicket ticket)
    {
        try
        {
            var text = File.ReadAllText(path);
            if (!text.StartsWith("//", StringComparison.Ordinal))
                return false;
            var json = text[2..].Trim();
            if (string.IsNullOrWhiteSpace(json) || json == "null")
                return false;
            using var doc = System.Text.Json.JsonDocument.Parse(json);
            if (!doc.RootElement.TryGetProperty("session", out var sessionEl))
                return false;
            var session = sessionEl.GetString();
            return !string.IsNullOrEmpty(session)
                   && string.Equals(session, ticket.Ticket, StringComparison.Ordinal);
        }
        catch
        {
            return false;
        }
    }

    private async Task BrowseSkyrimAsync()
    {
        ClearMessage();

        var dialog = new OpenFolderDialog
        {
            Title = "Selecione a pasta do Skyrim Special Edition",
            Multiselect = false
        };

        if (dialog.ShowDialog() != true)
            return;

        var validated = _skyrimDetection.ValidatePath(dialog.FolderName);
        if (validated is null)
        {
            ShowMessage(
                "Esta pasta não contém uma instalação válida do Skyrim Special Edition.",
                isError: true);
            return;
        }

        _logger.Info($"Caminho selecionado manualmente: {validated.InstallPath}");

        IsBusy = true;
        try
        {
            _configuration.UpdateSkyrimPath(validated.InstallPath);
            await _configuration.SaveAsync().ConfigureAwait(true);
            ApplySkyrimInstall(validated.InstallPath, "Skyrim detectado", "Caminho definido manualmente.");
            ShowMessage("Instalação do Skyrim salva com sucesso.", isError: false);
        }
        catch (UnauthorizedAccessException)
        {
            ShowMessage("Sem permissão para salvar a configuração.", isError: true);
        }
        catch (Exception ex)
        {
            _logger.Error("Falha ao salvar caminho do Skyrim.", ex);
            ShowMessage("Não foi possível salvar a configuração.", isError: true);
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task BrowseSkyMpClientAsync()
    {
        var dialog = new OpenFolderDialog
        {
            Title = "Selecione a pasta do cliente SkyMP",
            Multiselect = false
        };

        if (dialog.ShowDialog() != true)
            return;

        SettingsClientPath = dialog.FolderName;
        _logger.Info($"Pasta do cliente selecionada: {SettingsClientPath}");

        // Tenta achar um .exe no topo da pasta.
        try
        {
            var exes = Directory.GetFiles(dialog.FolderName, "*.exe", SearchOption.TopDirectoryOnly);
            if (exes.Length == 1)
            {
                SettingsExecutable = exes[0];
                _logger.Info($"Executável inferido: {SettingsExecutable}");
            }
        }
        catch (Exception ex)
        {
            _logger.Warning($"Não foi possível inspecionar a pasta do cliente: {ex.Message}");
        }

        await Task.CompletedTask.ConfigureAwait(true);
    }

    private async Task BrowseSkyMpExecutableAsync()
    {
        var dialog = new OpenFileDialog
        {
            Title = "Selecione o executável do cliente SkyMP",
            Filter = "Executáveis (*.exe)|*.exe|Todos os arquivos (*.*)|*.*",
            CheckFileExists = true
        };

        if (dialog.ShowDialog() != true)
            return;

        SettingsExecutable = dialog.FileName;
        var dir = Path.GetDirectoryName(dialog.FileName);
        if (!string.IsNullOrWhiteSpace(dir) && string.IsNullOrWhiteSpace(SettingsClientPath))
            SettingsClientPath = dir;

        _logger.Info($"Executável selecionado: {SettingsExecutable}");

        var validated = _skyMpDetection.Validate(SettingsClientPath, SettingsExecutable);
        if (!validated.IsValid)
            ShowMessage(validated.ValidationMessage ?? "Executável inválido.", isError: true);
        else
            ShowMessage("Executável validado.", isError: false);

        await Task.CompletedTask.ConfigureAwait(true);
    }

    private async Task SaveSettingsAsync()
    {
        ClearMessage();
        HasTestResult = false;

        var workingDir = string.IsNullOrWhiteSpace(SettingsExecutable)
            ? SettingsClientPath
            : Path.GetDirectoryName(SettingsExecutable) ?? SettingsClientPath;

        var validated = _skyMpDetection.Validate(SettingsClientPath, SettingsExecutable, workingDir);
        IsSkyMpReady = validated.IsValid;

        SettingsServerAddress = ProductionEndpoints.ServerAddress;
        SettingsServerPort = ProductionEndpoints.ServerPort.ToString();
        SettingsApiBaseUrl = ProductionEndpoints.ApiBaseUrl;

        _configuration.Apply(c =>
        {
            c.SkyMpClientPath = SettingsClientPath?.Trim() ?? string.Empty;
            c.SkyMpExecutable = SettingsExecutable?.Trim() ?? string.Empty;
            c.SkyMpArguments = SettingsArguments ?? string.Empty;
            c.SkyMpWorkingDirectory = workingDir?.Trim() ?? string.Empty;
            ProductionEndpoints.Apply(c);
            c.LaunchMode = LaunchModes.SkyMp;
            c.LauncherVersion = _updates.InstalledVersion;
            if (AllowChannelSelection)
            {
                c.UpdateChannel = UpdateChannels.Normalize(SettingsUpdateChannel);
                _updates.SetChannel(c.UpdateChannel);
            }
        });
        UpdateChannelText = $"Canal: {UpdateChannels.Normalize(_configuration.Config.UpdateChannel)}";

        IsBusy = true;
        try
        {
            await _configuration.SaveAsync().ConfigureAwait(true);
            await RefreshServerStatusAsync().ConfigureAwait(true);
            UpdatePrimaryActionState();

            ShowMessage(
                validated.IsValid
                    ? "Configurações salvas."
                    : "Configurações salvas, mas o cliente SkyMP ainda precisa de ajuste.",
                isError: !validated.IsValid);

            if (validated.IsValid)
                IsSettingsOpen = false;
        }
        catch (UnauthorizedAccessException)
        {
            ShowMessage("Sem permissão para salvar a configuração.", isError: true);
        }
        catch (Exception ex)
        {
            _logger.Error("Falha ao salvar configurações.", ex);
            ShowMessage("Não foi possível salvar as configurações.", isError: true);
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task TestConfigurationAsync()
    {
        HasTestResult = false;
        IsBusy = true;

        try
        {
            var temp = new AppConfig
            {
                SkyrimPath = _configuration.Config.SkyrimPath,
                SkyMpClientPath = SettingsClientPath,
                SkyMpExecutable = SettingsExecutable,
                SkyMpArguments = SettingsArguments,
                SkyMpWorkingDirectory = string.IsNullOrWhiteSpace(SettingsExecutable)
                    ? SettingsClientPath
                    : Path.GetDirectoryName(SettingsExecutable) ?? SettingsClientPath,
                ServerAddress = ProductionEndpoints.ServerAddress,
                ServerPort = ProductionEndpoints.ServerPort,
                ApiBaseUrl = ProductionEndpoints.ApiBaseUrl,
                GameServerId = ProductionEndpoints.GameServerId,
                LaunchMode = LaunchModes.SkyMp,
                LauncherVersion = "0.0.2"
            };

            var result = await _configurationTest.TestAsync(temp).ConfigureAwait(true);
            TestResultText = result.Summary;
            HasTestResult = true;
            ShowMessage(
                result.OverallSuccess ? "Teste concluído com sucesso." : "Teste concluiu com pendências.",
                isError: !result.OverallSuccess);
        }
        catch (Exception ex)
        {
            _logger.Error("Falha no teste de configuração.", ex);
            ShowMessage("Não foi possível completar o teste de configuração.", isError: true);
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task RunInstallProbeAsync()
    {
        HasTestResult = false;
        IsBusy = true;
        try
        {
            ShowMessage("Rodando diagnóstico da instalação…", isError: false);
            var result = await _installProbe.RunAsync(_configuration.Config).ConfigureAwait(true);
            TestResultText = result.Summary;
            HasTestResult = true;
            ShowMessage(
                result.OverallSuccess
                    ? $"Diagnóstico OK. Relatório: {result.ReportPath}"
                    : $"Diagnóstico com falhas. Relatório: {result.ReportPath}",
                isError: !result.OverallSuccess);
        }
        catch (Exception ex)
        {
            _logger.Error("Falha no install probe.", ex);
            ShowMessage("Não foi possível rodar o diagnóstico.", isError: true);
        }
        finally
        {
            IsBusy = false;
        }
    }

    private void OpenInstallProbeReport()
    {
        try
        {
            AppPaths.EnsureDirectories();
            var latest = Path.Combine(AppPaths.LogsDirectory, "install-probe-latest.txt");
            if (File.Exists(latest))
            {
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo
                {
                    FileName = latest,
                    UseShellExecute = true
                });
                return;
            }

            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo
            {
                FileName = AppPaths.LogsDirectory,
                UseShellExecute = true
            });
        }
        catch (Exception ex)
        {
            _logger.Warning($"Não foi possível abrir o relatório do probe: {ex.Message}");
            ShowMessage("Não foi possível abrir o relatório. Veja AppData\\Roaming\\SkyrimRP\\Launcher\\Logs", isError: true);
        }
    }

    private async Task RefreshServerStatusAsync()
    {
        ServerStatusText = "VERIFICANDO";
        PingText = "—";
        PlayersText = "—";

        try
        {
            var host = _configuration.Config.ServerAddress;
            var port = _configuration.Config.ServerPort;
            var status = await _serverStatus.GetServerStatusAsync(host, port).ConfigureAwait(true);
            IsServerOnline = status.IsOnline;
            ServerStatusText = status.IsOnline ? "ONLINE" : "OFFLINE";
            PingText = status.Ping.HasValue ? $"{status.Ping} ms" : "—";
            PlayersText = FormatPlayers(status.PlayerCount, status.MaxPlayers);
            if (status.IsOnline && status.PlayerCount.HasValue)
            {
                ServerStatusText = status.MaxPlayers.HasValue
                    ? $"ONLINE · {status.PlayerCount}/{status.MaxPlayers}"
                    : $"ONLINE · {status.PlayerCount}";
            }
        }
        catch (Exception ex)
        {
            _logger.Error("Falha ao obter status do servidor.", ex);
            IsServerOnline = false;
            ServerStatusText = "OFFLINE";
            PingText = "—";
            PlayersText = "—";
        }
        finally
        {
            UpdatePrimaryActionState();
        }
    }

    private static string FormatPlayers(int? players, int? maxPlayers)
    {
        if (!players.HasValue)
            return "—";
        return maxPlayers.HasValue ? $"{players}/{maxPlayers}" : players.Value.ToString();
    }

    private void OpenSettings()
    {
        LoadSettingsFromConfig();
        HasTestResult = false;
        IsSettingsOpen = true;
    }

    private void ApplySkyrimInstall(string path, string status, string detail)
    {
        SkyrimPath = path;
        SkyrimStatusText = status;
        StatusDetail = detail;
        IsSkyrimReady = true;
    }

    private void ApplySkyrimMissing()
    {
        SkyrimPath = string.Empty;
        SkyrimStatusText = "Skyrim não encontrado";
        StatusDetail = "Selecione a pasta que contém SkyrimSE.exe.";
        IsSkyrimReady = false;
    }

    private void UpdatePrimaryActionState()
    {
        if (IsUpdateBlocking)
        {
            PrimaryActionLabel = "ATUALIZAÇÃO OBRIGATÓRIA";
            IsPrimaryActionEnabled = false;
            return;
        }

        if (!IsSkyrimReady)
        {
            PrimaryActionLabel = "LOCALIZAR SKYRIM";
            IsPrimaryActionEnabled = true;
            return;
        }

        if (!IsSkyMpReady)
        {
            PrimaryActionLabel = IsDeveloperMode ? "CONFIGURAR SKYMP" : "LOCALIZAR SKYRIM";
            IsPrimaryActionEnabled = true;
            return;
        }

        if (!IsAuthenticated)
        {
            PrimaryActionLabel = "ENTRAR / CRIAR CONTA";
            IsPrimaryActionEnabled = true;
            return;
        }

        if (!SelectedCharacterId.HasValue)
        {
            PrimaryActionLabel = "ESCOLHER PERSONAGEM";
            IsPrimaryActionEnabled = true;
            return;
        }

        if (!IsServerOnline)
        {
            PrimaryActionLabel = "SERVIDOR OFFLINE";
            IsPrimaryActionEnabled = false;
            return;
        }

        PrimaryActionLabel = "JOGAR";
        IsPrimaryActionEnabled = true;
    }

    private async Task CheckForUpdatesInBackgroundAsync()
    {
        try
        {
            var info = await _updates.CheckForUpdatesAsync().ConfigureAwait(true);
            if (info is null)
                return;

            _availableUpdate = info;
            IsUpdateMandatory = info.IsMandatory;
            IsUpdateBlocking = info.IsMandatory;
            UpdatePromptTitle = info.IsMandatory
                ? "Atualização obrigatória"
                : "Nova versão disponível";
            UpdatePromptMessage = info.IsMandatory
                ? $"Uma atualização obrigatória é necessária para continuar.{Environment.NewLine}Versão: {info.Version}"
                : $"Nova versão disponível: {info.Version}";
            UpdateProgressText = string.Empty;
            UpdateProgressPercent = 0;
            IsUpdatePromptVisible = true;
        }
        catch (Exception ex)
        {
            _logger.Warning($"Background update check failed: {ex.GetType().Name}");
        }
    }

    private async Task UpdateNowAsync()
    {
        if (_availableUpdate is null)
            return;

        _updateDownloadCts?.Cancel();
        _updateDownloadCts = new CancellationTokenSource();
        IsUpdateDownloading = true;
        UpdateProgressText = "Baixando atualização";
        UpdateProgressPercent = 0;

        var progress = new Progress<int>(p =>
        {
            UpdateProgressPercent = p;
            UpdateProgressText = $"Baixando atualização{Environment.NewLine}{p}%";
        });

        try
        {
            var result = await _updates.DownloadUpdateAsync(
                _availableUpdate,
                progress,
                _updateDownloadCts.Token).ConfigureAwait(true);

            if (!result.Success)
            {
                ShowMessage(result.ErrorMessage ?? "Falha ao baixar atualização.", isError: true);
                return;
            }

            UpdateProgressText = "Aplicando atualização…";
            await _updates.ApplyUpdateAndRestartAsync(_availableUpdate).ConfigureAwait(true);
        }
        catch (Exception ex)
        {
            _logger.Error("Update failed", ex);
            ShowMessage("Não foi possível aplicar a atualização.", isError: true);
        }
        finally
        {
            IsUpdateDownloading = false;
        }
    }

    private void DismissOptionalUpdate()
    {
        if (IsUpdateMandatory)
            return;
        IsUpdatePromptVisible = false;
    }

    private void CancelUpdateDownload()
    {
        _updateDownloadCts?.Cancel();
        UpdateProgressText = "Cancelando…";
    }

    private async Task LoginAsync()
    {
        ClearMessage();
        if (IsUpdateBlocking)
        {
            ShowMessage("Atualize o launcher para continuar.", isError: true);
            return;
        }

        IsBusy = true;
        try
        {
            var (ok, error) = await _auth.LoginAsync(AuthUsername, AuthPassword, RememberMe).ConfigureAwait(true);
            if (!ok)
            {
                ShowMessage(error ?? "Falha de autenticação.", isError: true);
                return;
            }
            IsAuthenticated = true;
            AccountLabel = _auth.Account?.Username ?? AuthUsername;
            AuthPassword = string.Empty;
            IsRegisterMode = false;
            AuthPanel = AuthPanelKind.Characters;
            IsAuthOpen = true;
            await LoadAccountProfileAsync().ConfigureAwait(true);
            await RefreshCharactersAsync().ConfigureAwait(true);
            ShowMessage("Login ok. Selecione um personagem.", isError: false);
        }
        catch (Exception ex)
        {
            _logger.Error("Falha no login.", ex);
            ShowMessage(
                "Não foi possível autenticar. Verifique sua conexão ou se o servidor está online.",
                isError: true);
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task RegisterAsync()
    {
        ClearMessage();

        if (string.IsNullOrWhiteSpace(AuthUsername) || AuthUsername.Trim().Length < 3)
        {
            ShowMessage("Username deve ter no mínimo 3 caracteres.", isError: true);
            return;
        }

        if (string.IsNullOrWhiteSpace(AuthEmail) || !AuthEmail.Contains('@'))
        {
            ShowMessage("Informe um email válido.", isError: true);
            return;
        }

        if (string.IsNullOrWhiteSpace(AuthPassword) || AuthPassword.Length < 8)
        {
            ShowMessage("Senha deve ter no mínimo 8 caracteres.", isError: true);
            return;
        }

        IsBusy = true;
        try
        {
            var (ok, error) = await _auth.RegisterAsync(AuthUsername.Trim(), AuthEmail.Trim(), AuthPassword).ConfigureAwait(true);
            if (!ok)
            {
                ShowMessage(error ?? "Falha no cadastro.", isError: true);
                return;
            }
            IsRegisterMode = false;
            ShowMessage("Conta criada. Agora faça login.", isError: false);
        }
        catch (Exception ex)
        {
            _logger.Error("Falha no registro.", ex);
            ShowMessage(
                "Não foi possível criar a conta. Verifique sua conexão ou se o servidor está online.",
                isError: true);
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task LogoutAsync()
    {
        IsBusy = true;
        try
        {
            _tickets.ClearProvisionalTicketFiles(_configuration.Config.SkyrimPath);
            await _auth.LogoutAsync().ConfigureAwait(true);
            IsAuthenticated = false;
            ClearAdminState();
            AccountLabel = "Não autenticado";
            AccountStatusText = "—";
            AccountCreatedAtText = "—";
            AccountIdText = "—";
            SelectedCharacterId = null;
            Characters.Clear();
            NotifyCharacterLabel();
            IsRegisterMode = false;
            AuthPanel = AuthPanelKind.Login;
            IsAuthOpen = true;
            ShowMessage("Sessão encerrada. Entre novamente quando quiser.", isError: false);
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task RefreshCharactersAsync()
    {
        if (!IsAuthenticated) return;
        try
        {
            var list = await _characters.ListAsync().ConfigureAwait(true);
            Characters.Clear();
            foreach (var c in list)
                Characters.Add(c);
            if (SelectedCharacterId is Guid id && list.All(c => c.Id != id))
                SelectedCharacterId = null;
            NotifyCharacterLabel();
            OnPropertyChanged(nameof(SelectedCharacterDetailText));
        }
        catch (Exception ex)
        {
            _logger.Error("Falha ao listar personagens.", ex);
            ShowMessage("Não foi possível carregar personagens.", isError: true);
        }
    }

    private async Task CreateCharacterAsync()
    {
        if (string.IsNullOrWhiteSpace(NewCharacterName))
        {
            ShowMessage("Informe um nome de personagem.", isError: true);
            return;
        }
        IsBusy = true;
        try
        {
            var slot = Enumerable.Range(1, 3).FirstOrDefault(s => Characters.All(c => c.SlotNumber != s));
            if (slot == 0)
            {
                ShowMessage("Limite de personagens atingido.", isError: true);
                return;
            }
            var created = await _characters.CreateAsync(NewCharacterName.Trim(), slot).ConfigureAwait(true);
            Characters.Add(created);
            SelectedCharacterId = created.Id;
            NewCharacterName = string.Empty;
            NotifyCharacterLabel();
            ShowMessage($"Personagem {created.Name} criado.", isError: false);
        }
        catch (Exception ex)
        {
            _logger.Error("Falha ao criar personagem.", ex);
            ShowMessage("Não foi possível criar o personagem.", isError: true);
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task SelectCharacterAsync()
    {
        if (!SelectedCharacterId.HasValue) return;
        IsBusy = true;
        try
        {
            await _characters.SelectAsync(SelectedCharacterId.Value).ConfigureAwait(true);
            IsAuthOpen = false;
            ShowMessage("Personagem selecionado.", isError: false);
            UpdatePrimaryActionState();
        }
        catch (Exception ex)
        {
            _logger.Error("Falha ao selecionar personagem.", ex);
            ShowMessage("Não foi possível selecionar o personagem.", isError: true);
        }
        finally
        {
            IsBusy = false;
        }
    }

    private void RaiseBusyCommands()
    {
        (PrimaryActionCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
        (BrowseSkyrimCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
        (RefreshServerStatusCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
        (BrowseSkyMpClientCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
        (BrowseSkyMpExecutableCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
        (SaveSettingsCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
        (TestConfigurationCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
        (RunInstallProbeCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
        (LoginCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
        (RegisterCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
        (LogoutCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
        (RefreshCharactersCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
        (CreateCharacterCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
        (SelectCharacterCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
    }

    private void ShowMessage(string message, bool isError)
    {
        IsErrorMessage = isError;
        UserMessage = message;
        NotifyToastPlacement();
    }

    private void ClearMessage()
    {
        UserMessage = null;
        IsErrorMessage = false;
        NotifyToastPlacement();
    }

    private void NotifyToastPlacement()
    {
        OnPropertyChanged(nameof(IsHomeToastVisible));
        OnPropertyChanged(nameof(IsAuthToastVisible));
        OnPropertyChanged(nameof(IsSettingsToastVisible));
    }

    private void NotifyCharacterLabel() => OnPropertyChanged(nameof(SelectedCharacterLabel));
}
