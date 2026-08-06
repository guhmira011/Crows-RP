using System.Diagnostics;
using System.Net.Sockets;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class GameLauncherService : IGameLauncherService
{
    private readonly LaunchArgumentResolver _argumentResolver;
    private readonly IProcessRunner _processRunner;
    private readonly IServerStatusService _serverStatus;
    private readonly ILaunchProfileService _profileService;
    private readonly ILoggingService _logger;

    public GameLauncherService(
        LaunchArgumentResolver argumentResolver,
        IProcessRunner processRunner,
        IServerStatusService serverStatus,
        ILaunchProfileService profileService,
        ILoggingService logger)
    {
        _argumentResolver = argumentResolver;
        _processRunner = processRunner;
        _serverStatus = serverStatus;
        _profileService = profileService;
        _logger = logger;
    }

    public async Task<LaunchResult> LaunchAsync(LaunchProfile profile, CancellationToken cancellationToken = default)
    {
        _logger.Info($"Tentativa de inicialização | perfil={profile.Name}");
        _logger.Info($"Perfil selecionado: {profile.Name}");

        try
        {
            var validation = _profileService.ValidateProfile(profile);
            if (!validation.IsValid)
            {
                _logger.Error($"Falha na inicialização: {validation.ErrorMessage}");
                return LaunchResult.Fail(validation.ErrorMessage ?? "Perfil inválido.");
            }

            if (profile.RequiresServer)
            {
                var status = await _serverStatus
                    .GetServerStatusAsync(profile.ServerAddress!, profile.ServerPort!.Value, cancellationToken)
                    .ConfigureAwait(false);

                if (!status.IsOnline)
                {
                    _logger.Info("Servidor offline");
                    return LaunchResult.Fail(
                        $"Não foi possível conectar ao servidor local.{Environment.NewLine}" +
                        $"Verifique se o servidor está iniciado em {profile.ServerAddress}:{profile.ServerPort}.");
                }
            }

            ArgumentResolveResult resolved;
            try
            {
                resolved = _argumentResolver.Resolve(
                    profile.Arguments,
                    profile.ServerAddress,
                    profile.ServerPort,
                    profile.SkyrimPath,
                    profile.ClientPath);
            }
            catch (FormatException ex)
            {
                _logger.Error("Argumentos inválidos.", ex);
                return LaunchResult.Fail("Os argumentos de inicialização estão inválidos.");
            }

            if (!resolved.Success)
            {
                _logger.Error($"Falha na inicialização: {resolved.ErrorMessage}");
                return LaunchResult.Fail(resolved.ErrorMessage ?? "Falha ao resolver argumentos.");
            }

            _logger.Info($"Argumentos resolvidos: {SensitiveArgumentMasker.MaskForLog(resolved.ResolvedArguments)}");

            // ArgumentList exige UseShellExecute=false; evita concatenação insegura de argumentos.
            var startInfo = new ProcessStartInfo
            {
                FileName = profile.ExecutablePath,
                WorkingDirectory = profile.WorkingDirectory,
                UseShellExecute = false
            };

            foreach (var arg in resolved.ArgumentList)
                startInfo.ArgumentList.Add(arg);

            cancellationToken.ThrowIfCancellationRequested();

            _logger.Info(
                $"Iniciando processo: exe={profile.ExecutablePath} cwd={profile.WorkingDirectory}");

            var started = _processRunner.Start(startInfo);
            if (!started.Success)
            {
                var detail = string.IsNullOrWhiteSpace(started.ErrorMessage)
                    ? "erro desconhecido"
                    : started.ErrorMessage.Trim();
                _logger.Error(
                    $"Falha na inicialização: {detail} | exe={profile.ExecutablePath} | cwd={profile.WorkingDirectory}");

                if (detail.Contains("eleva", StringComparison.OrdinalIgnoreCase) ||
                    detail.Contains("elevation", StringComparison.OrdinalIgnoreCase) ||
                    detail.Contains("requer elevação", StringComparison.OrdinalIgnoreCase))
                {
                    return LaunchResult.Fail(
                        "O Windows pediu permissão de Administrador para o SKSE.\n" +
                        "Na pasta do Skyrim: clique com o botão direito em skse64_loader.exe → " +
                        "Propriedades → Compatibilidade → desmarque \"Executar este programa como administrador\".\n" +
                        "Depois tente JOGAR de novo.");
                }

                return LaunchResult.Fail(
                    "Não foi possível iniciar o SKSE.\n" + detail);
            }

            _logger.Info($"Processo iniciado (PID {started.ProcessId})");
            return LaunchResult.Ok(started.ProcessId!.Value);
        }
        catch (OperationCanceledException)
        {
            _logger.Warning("Inicialização cancelada.");
            return LaunchResult.Fail("Inicialização cancelada.");
        }
        catch (SocketException ex)
        {
            _logger.Error("Falha na inicialização (rede).", ex);
            return LaunchResult.Fail("Não foi possível conectar ao servidor local.");
        }
        catch (UnauthorizedAccessException ex)
        {
            _logger.Error("Falha na inicialização (permissão).", ex);
            return LaunchResult.Fail("Sem permissão para iniciar o processo.");
        }
        catch (Exception ex)
        {
            _logger.Error("Falha na inicialização.", ex);
            return LaunchResult.Fail("Ocorreu um erro ao iniciar. Consulte os logs para detalhes.");
        }
    }
}
