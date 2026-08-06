using System.IO;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class LaunchProfileService : ILaunchProfileService
{
    public LaunchProfile CreateVanillaProfile(AppConfig config)
    {
        var skyrimPath = config.SkyrimPath?.Trim() ?? string.Empty;
        var exe = string.IsNullOrWhiteSpace(skyrimPath)
            ? string.Empty
            : SkyrimPaths.GetExecutablePath(skyrimPath);

        return new LaunchProfile
        {
            Name = LaunchModes.GetDisplayName(LaunchModes.Vanilla),
            ExecutablePath = exe,
            Arguments = string.Empty,
            WorkingDirectory = skyrimPath,
            RequiresSkyrim = true,
            RequiresServer = false,
            SkyrimPath = skyrimPath,
            ClientPath = null,
            ServerAddress = config.ServerAddress,
            ServerPort = config.ServerPort
        };
    }

    public LaunchProfile CreateSkyMpProfile(AppConfig config)
    {
        var skyrimPath = config.SkyrimPath?.Trim() ?? string.Empty;
        var clientPath = config.SkyMpClientPath?.Trim() ?? string.Empty;
        var executable = config.SkyMpExecutable?.Trim() ?? string.Empty;

        // Produção: SKSE na pasta do Skyrim (pacote oficial não traz Client.exe).
        if (string.IsNullOrWhiteSpace(executable) && !string.IsNullOrWhiteSpace(skyrimPath))
        {
            var skse = Path.Combine(skyrimPath, "skse64_loader.exe");
            if (File.Exists(skse))
                executable = skse;
        }

        var workingDirectory = string.IsNullOrWhiteSpace(config.SkyMpWorkingDirectory)
            ? (!string.IsNullOrWhiteSpace(skyrimPath)
                ? skyrimPath
                : (string.IsNullOrWhiteSpace(executable)
                    ? clientPath
                    : Path.GetDirectoryName(executable) ?? clientPath))
            : config.SkyMpWorkingDirectory.Trim();

        return new LaunchProfile
        {
            Name = LaunchModes.GetDisplayName(LaunchModes.SkyMp),
            ExecutablePath = executable,
            Arguments = config.SkyMpArguments ?? string.Empty,
            WorkingDirectory = workingDirectory,
            RequiresSkyrim = true,
            RequiresServer = true,
            SkyrimPath = config.SkyrimPath,
            ClientPath = string.IsNullOrWhiteSpace(clientPath) ? skyrimPath : clientPath,
            ServerAddress = config.ServerAddress,
            ServerPort = config.ServerPort
        };
    }

    public LaunchProfile CreateSelectedProfile(AppConfig config)
    {
        return LaunchModes.Normalize(config.LaunchMode) == LaunchModes.Vanilla
            ? CreateVanillaProfile(config)
            : CreateSkyMpProfile(config);
    }

    public LaunchProfileValidationResult ValidateProfile(LaunchProfile profile)
    {
        if (profile is null)
            return LaunchProfileValidationResult.Fail("Perfil de inicialização inválido.");

        if (string.IsNullOrWhiteSpace(profile.Name))
            return LaunchProfileValidationResult.Fail("O perfil não possui nome.");

        if (string.IsNullOrWhiteSpace(profile.ExecutablePath))
            return LaunchProfileValidationResult.Fail("Executável não configurado.");

        if (!File.Exists(profile.ExecutablePath))
            return LaunchProfileValidationResult.Fail("Executável não encontrado.");

        if (string.IsNullOrWhiteSpace(profile.WorkingDirectory) || !Directory.Exists(profile.WorkingDirectory))
            return LaunchProfileValidationResult.Fail("Diretório de trabalho inválido.");

        if (profile.RequiresSkyrim)
        {
            if (string.IsNullOrWhiteSpace(profile.SkyrimPath) ||
                !SkyrimPaths.IsValidInstallDirectory(profile.SkyrimPath))
            {
                return LaunchProfileValidationResult.Fail("Instalação do Skyrim não encontrada.");
            }
        }

        if (profile.RequiresServer)
        {
            if (!NetworkValidation.IsValidHost(profile.ServerAddress))
                return LaunchProfileValidationResult.Fail("Endereço do servidor inválido.");

            if (!profile.ServerPort.HasValue || !NetworkValidation.IsValidPort(profile.ServerPort.Value))
                return LaunchProfileValidationResult.Fail("Porta do servidor inválida.");
        }

        return LaunchProfileValidationResult.Ok();
    }
}
