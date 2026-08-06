using System.Diagnostics;
using System.IO;
using System.Windows.Input;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Models.Mods;

namespace SkyrimRPLauncher.ViewModels;

public sealed partial class MainViewModel
{
    private bool _isModsOpen;
    private string _modsStatusText = "—";
    private string _modsChannelText = "—";
    private string _modsVersionText = "—";
    private string _modsStateText = "PRONTO";
    private string _modsProgressText = string.Empty;
    private string _modsCurrentModText = string.Empty;
    private string _modsSpeedText = string.Empty;
    private string _modsEtaText = string.Empty;
    private string _modsErrorText = string.Empty;
    private string _modsCountText = "0 mods";
    private string _modsDownloadTotalText = "—";
    private double _modsProgressPercent;
    private ModSyncUiState _modsUiState = ModSyncUiState.Idle;

    private void InitModsCommands()
    {
        OpenModsCommand = new AsyncRelayCommand(OpenModsAsync, () => !IsBusy);
        CloseModsCommand = new RelayCommand(() => IsModsOpen = false);
        VerifyModsCommand = new AsyncRelayCommand(VerifyModsAsync, () => !IsBusy);
        RepairModsCommand = new AsyncRelayCommand(RepairModsAsync, () => !IsBusy);
        OpenModsLogsCommand = new RelayCommand(OpenModsLogs);
    }

    public ICommand OpenModsCommand { get; private set; } = null!;
    public ICommand CloseModsCommand { get; private set; } = null!;
    public ICommand VerifyModsCommand { get; private set; } = null!;
    public ICommand RepairModsCommand { get; private set; } = null!;
    public ICommand OpenModsLogsCommand { get; private set; } = null!;

    public bool IsModsOpen
    {
        get => _isModsOpen;
        set => SetProperty(ref _isModsOpen, value);
    }

    public string ModsStatusText
    {
        get => _modsStatusText;
        set => SetProperty(ref _modsStatusText, value);
    }

    public string ModsChannelText
    {
        get => _modsChannelText;
        set => SetProperty(ref _modsChannelText, value);
    }

    public string ModsVersionText
    {
        get => _modsVersionText;
        set => SetProperty(ref _modsVersionText, value);
    }

    public string ModsStateText
    {
        get => _modsStateText;
        set => SetProperty(ref _modsStateText, value);
    }

    public string ModsProgressText
    {
        get => _modsProgressText;
        set => SetProperty(ref _modsProgressText, value);
    }

    public string ModsCurrentModText
    {
        get => _modsCurrentModText;
        set => SetProperty(ref _modsCurrentModText, value);
    }

    public string ModsSpeedText
    {
        get => _modsSpeedText;
        set => SetProperty(ref _modsSpeedText, value);
    }

    public string ModsEtaText
    {
        get => _modsEtaText;
        set => SetProperty(ref _modsEtaText, value);
    }

    public string ModsErrorText
    {
        get => _modsErrorText;
        set => SetProperty(ref _modsErrorText, value);
    }

    public string ModsCountText
    {
        get => _modsCountText;
        set => SetProperty(ref _modsCountText, value);
    }

    public string ModsDownloadTotalText
    {
        get => _modsDownloadTotalText;
        set => SetProperty(ref _modsDownloadTotalText, value);
    }

    public double ModsProgressPercent
    {
        get => _modsProgressPercent;
        set => SetProperty(ref _modsProgressPercent, value);
    }

    private async Task OpenModsAsync()
    {
        IsModsOpen = true;
        ModsChannelText = UpdateChannels.Normalize(_configuration.Config.ModlistChannel);
        ModsStatusText = "Painel de mods Crows RP";
        await Task.CompletedTask.ConfigureAwait(true);
    }

    private async Task VerifyModsAsync()
    {
        var skyrim = _configuration.Config.SkyrimPath;
        if (string.IsNullOrWhiteSpace(skyrim) || !Directory.Exists(skyrim))
        {
            ModsErrorText = "Pasta do Skyrim inválida.";
            ModsStateText = "ERRO";
            return;
        }

        IsBusy = true;
        try
        {
            var progress = new Progress<ModSyncProgress>(ApplyModsProgress);
            var result = await _modSync.VerifyAsync(skyrim, progress).ConfigureAwait(true);
            ApplyModsResult(result);
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task RepairModsAsync()
    {
        var skyrim = _configuration.Config.SkyrimPath;
        if (string.IsNullOrWhiteSpace(skyrim) || !Directory.Exists(skyrim))
        {
            ModsErrorText = "Pasta do Skyrim inválida.";
            ModsStateText = "ERRO";
            return;
        }

        IsBusy = true;
        try
        {
            var progress = new Progress<ModSyncProgress>(ApplyModsProgress);
            var result = await _modSync.RepairAsync(skyrim, progress).ConfigureAwait(true);
            ApplyModsResult(result);
        }
        finally
        {
            IsBusy = false;
        }
    }

    private void OpenModsLogs()
    {
        var dir = _modSync.GetLogsDirectory();
        Directory.CreateDirectory(dir);
        Process.Start(new ProcessStartInfo
        {
            FileName = dir,
            UseShellExecute = true
        });
    }

    private void ApplyModsProgress(ModSyncProgress p)
    {
        _modsUiState = p.State;
        ModsStateText = p.State switch
        {
            ModSyncUiState.Checking => "VERIFICANDO",
            ModSyncUiState.Downloading => "BAIXANDO",
            ModSyncUiState.Validating => "VALIDANDO",
            ModSyncUiState.Installing => "INSTALANDO",
            ModSyncUiState.Repairing => "REPARANDO",
            ModSyncUiState.Ready => "PRONTO",
            ModSyncUiState.Error => "ERRO",
            _ => "—"
        };
        ModsStatusText = p.Message;
        ModsCurrentModText = p.CurrentMod ?? string.Empty;
        ModsProgressPercent = p.Percent;
        ModsProgressText = p.TotalMods > 0
            ? $"{p.CompletedMods} / {p.TotalMods}"
            : string.Empty;
        ModsSpeedText = p.BytesPerSecond > 0
            ? $"{FormatBytes((long)p.BytesPerSecond)}/s"
            : string.Empty;
        ModsEtaText = p.EstimatedRemaining is { } eta
            ? eta.ToString(@"mm\:ss")
            : string.Empty;
        ModsDownloadTotalText = p.TotalDownloadBytes > 0
            ? FormatBytes(p.TotalDownloadBytes)
            : ModsDownloadTotalText;
        if (!string.IsNullOrWhiteSpace(p.Error))
            ModsErrorText = p.Error;
    }

    private void ApplyModsResult(ModSyncResult result)
    {
        if (result.Plan is not null)
        {
            ModsVersionText = result.Plan.Modlist.ModlistVersion;
            ModsChannelText = result.Plan.Modlist.Channel;
            ModsCountText = $"{result.Plan.Modlist.Mods.Count} mods";
            ModsDownloadTotalText = FormatBytes(result.Plan.TotalDownloadBytes);
        }

        if (result.Success)
        {
            ModsStateText = "PRONTO";
            ModsStatusText = result.Message;
            ModsErrorText = string.Empty;
        }
        else
        {
            ModsStateText = "ERRO";
            ModsErrorText = result.Errors.FirstOrDefault() ?? result.Message;
            ModsStatusText = result.Message;
        }
    }

    private static string FormatBytes(long bytes)
    {
        if (bytes < 1024) return $"{bytes} B";
        if (bytes < 1024 * 1024) return $"{bytes / 1024.0:0.0} KB";
        if (bytes < 1024L * 1024 * 1024) return $"{bytes / (1024.0 * 1024):0.0} MB";
        return $"{bytes / (1024.0 * 1024 * 1024):0.00} GB";
    }
}
