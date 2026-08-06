using System.Diagnostics;
using System.IO;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Models.Mods;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class ModSyncService : IModSyncService
{
    private readonly IModlistFeedService _feed;
    private readonly IModSyncPlanner _planner;
    private readonly IModInstallationService _installation;
    private readonly IModStateService _state;
    private readonly IModValidationService _validation;
    private readonly IConfigurationService _configuration;
    private readonly ILoggingService _logger;

    public ModSyncService(
        IModlistFeedService feed,
        IModSyncPlanner planner,
        IModInstallationService installation,
        IModStateService state,
        IModValidationService validation,
        IConfigurationService configuration,
        ILoggingService logger)
    {
        _feed = feed;
        _planner = planner;
        _installation = installation;
        _state = state;
        _validation = validation;
        _configuration = configuration;
        _logger = logger;
    }

    public string GetLogsDirectory() => ModSyncPaths.LogsRoot;

    public Task<ModSyncResult> VerifyAsync(
        string skyrimPath,
        IProgress<ModSyncProgress>? progress = null,
        CancellationToken cancellationToken = default) =>
        SyncCoreAsync(skyrimPath, repair: false, progress, cancellationToken);

    public Task<ModSyncResult> RepairAsync(
        string skyrimPath,
        IProgress<ModSyncProgress>? progress = null,
        CancellationToken cancellationToken = default) =>
        SyncCoreAsync(skyrimPath, repair: true, progress, cancellationToken);

    public Task<ModSyncResult> EnsureModsReadyAsync(
        string skyrimPath,
        IProgress<ModSyncProgress>? progress = null,
        CancellationToken cancellationToken = default) =>
        SyncCoreAsync(skyrimPath, repair: true, progress, cancellationToken);

    private async Task<ModSyncResult> SyncCoreAsync(
        string skyrimPath,
        bool repair,
        IProgress<ModSyncProgress>? progress,
        CancellationToken cancellationToken)
    {
        ModSyncPaths.EnsureDirectories();
        progress?.Report(new ModSyncProgress
        {
            State = ModSyncUiState.Checking,
            Message = "Preparando mods…"
        });

        try
        {
            var incomplete = await _installation.RecoverIncompleteTransactionAsync(skyrimPath, cancellationToken)
                .ConfigureAwait(false);
            if (!incomplete.Success)
            {
                // Rollback feito; continuar
                _logger.Warning(incomplete.Message);
            }

            var channel = UpdateChannels.Normalize(_configuration.Config.ModlistChannel);
            var modlist = await _feed.FetchModlistAsync(channel, cancellationToken).ConfigureAwait(false);

            var launcherVersion = string.IsNullOrWhiteSpace(_configuration.Config.LauncherVersion)
                ? "0.1.0"
                : _configuration.Config.LauncherVersion;

            var skyrimVer = TryReadSkyrimVersion(skyrimPath);
            var skseVer = File.Exists(Path.Combine(skyrimPath, "skse64_1_6_1170.dll")) ? "1.6.1170" : null;
            var compat = _validation.ValidateCompatibility(modlist, skyrimVer, skseVer, null);
            if (!compat.Success)
                return ModSyncResult.Fail(compat.Message, compat.Errors);

            var installed = await _state.LoadAsync(cancellationToken).ConfigureAwait(false);
            var plan = _planner.BuildPlan(modlist, installed, skyrimPath, launcherVersion);
            if (!plan.IsValid)
                return ModSyncResult.Fail("Não foi possível planejar a sincronização de mods.", plan.Errors, plan);

            var needsWork = plan.Items.Any(i =>
                i.Status is ModSyncStatus.Missing or ModSyncStatus.UpdateRequired or ModSyncStatus.RepairRequired
                    or ModSyncStatus.RemoveRequired);

            if (!needsWork)
            {
                progress?.Report(new ModSyncProgress
                {
                    State = ModSyncUiState.Ready,
                    Message = "Mods prontos.",
                    Percent = 100
                });
                return ModSyncResult.Ok("Mods prontos.", plan);
            }

            if (!repair && plan.Items.Any(i => i.Status == ModSyncStatus.RepairRequired))
            {
                return ModSyncResult.Fail(
                    "Arquivos de mods corrompidos. Use REPARAR.",
                    plan.Items.Where(i => i.Status == ModSyncStatus.RepairRequired).Select(i => i.ModId),
                    plan);
            }

            _logger.Info(
                $"Mod sync: download≈{plan.TotalDownloadBytes} bytes, ops={plan.Operations.Count}, channel={channel}");

            return await _installation.ApplyPlanAsync(plan, skyrimPath, progress, cancellationToken)
                .ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
            return ModSyncResult.Fail("Sincronização de mods cancelada.");
        }
        catch (Exception ex)
        {
            _logger.Error("Falha no Mod Sync.", ex);
            progress?.Report(new ModSyncProgress
            {
                State = ModSyncUiState.Error,
                Message = ex.Message,
                Error = ex.Message
            });
            return ModSyncResult.Fail(ex.Message);
        }
    }

    private static string? TryReadSkyrimVersion(string skyrimPath)
    {
        // Heurística: presença de executável SE 1.6.1170
        var exe = Path.Combine(skyrimPath, "SkyrimSE.exe");
        if (!File.Exists(exe))
            return null;
        try
        {
            var info = FileVersionInfo.GetVersionInfo(exe);
            return info.FileVersion;
        }
        catch
        {
            return "1.6.1170";
        }
    }
}
