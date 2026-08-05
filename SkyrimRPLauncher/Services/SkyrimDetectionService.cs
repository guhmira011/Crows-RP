using System.IO;
using Microsoft.Win32;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class SkyrimDetectionService : ISkyrimDetectionService
{
    private readonly ILoggingService _logger;

    public SkyrimDetectionService(ILoggingService logger)
    {
        _logger = logger;
    }

    public Task<GameInstallInfo?> DetectAsync()
    {
        return Task.Run(Detect);
    }

    public GameInstallInfo? ValidatePath(string directory)
    {
        if (string.IsNullOrWhiteSpace(directory))
            return null;

        try
        {
            var fullPath = Path.GetFullPath(directory.Trim());
            if (!Directory.Exists(fullPath))
                return null;

            var exePath = SkyrimPaths.GetExecutablePath(fullPath);
            if (!File.Exists(exePath))
                return null;

            return new GameInstallInfo
            {
                InstallPath = fullPath,
                ExecutablePath = exePath,
                IsValid = true,
                DetectionSource = "manual"
            };
        }
        catch (Exception ex)
        {
            _logger.Error("Falha ao validar pasta do Skyrim.", ex);
            return null;
        }
    }

    private GameInstallInfo? Detect()
    {
        try
        {
            var steamRoots = GetSteamLibraryRoots().ToList();

            if (steamRoots.Count == 0)
            {
                _logger.Warning("Steam não encontrada ou sem bibliotecas configuradas.");
                return null;
            }

            foreach (var libraryRoot in steamRoots)
            {
                var installPath = Path.Combine(libraryRoot, SkyrimPaths.RelativeInstallPath);
                var exePath = SkyrimPaths.GetExecutablePath(installPath);

                if (!File.Exists(exePath))
                    continue;

                var info = new GameInstallInfo
                {
                    InstallPath = installPath,
                    ExecutablePath = exePath,
                    IsValid = true,
                    DetectionSource = "steam"
                };

                _logger.Info($"Skyrim encontrado: {installPath}");
                return info;
            }

            _logger.Info("Skyrim não encontrado nas bibliotecas Steam.");
            return null;
        }
        catch (Exception ex)
        {
            _logger.Error("Erro durante detecção automática do Skyrim.", ex);
            return null;
        }
    }

    private IEnumerable<string> GetSteamLibraryRoots()
    {
        var roots = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var steamPath in GetSteamInstallPaths())
        {
            if (string.IsNullOrWhiteSpace(steamPath) || !Directory.Exists(steamPath))
                continue;

            roots.Add(steamPath);

            var vdfPath = Path.Combine(steamPath, "steamapps", "libraryfolders.vdf");
            foreach (var library in ParseLibraryFoldersVdf(vdfPath))
                roots.Add(library);
        }

        return roots;
    }

    private IEnumerable<string> GetSteamInstallPaths()
    {
        var candidates = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        TryAddRegistryPath(candidates, RegistryHive.LocalMachine, RegistryView.Registry64,
            @"SOFTWARE\WOW6432Node\Valve\Steam", "InstallPath");
        TryAddRegistryPath(candidates, RegistryHive.LocalMachine, RegistryView.Registry32,
            @"SOFTWARE\Valve\Steam", "InstallPath");
        TryAddRegistryPath(candidates, RegistryHive.CurrentUser, RegistryView.Default,
            @"SOFTWARE\Valve\Steam", "SteamPath");

        // Fallbacks comuns — não exclusivos de Program Files (x86)
        candidates.Add(@"C:\Program Files (x86)\Steam");
        candidates.Add(@"C:\Program Files\Steam");
        candidates.Add(@"D:\Steam");
        candidates.Add(@"D:\SteamLibrary");
        candidates.Add(@"E:\Steam");
        candidates.Add(@"E:\SteamLibrary");

        return candidates.Where(Directory.Exists);
    }

    private void TryAddRegistryPath(
        ISet<string> candidates,
        RegistryHive hive,
        RegistryView view,
        string subKey,
        string valueName)
    {
        try
        {
            using var baseKey = RegistryKey.OpenBaseKey(hive, view);
            using var key = baseKey.OpenSubKey(subKey);
            var value = key?.GetValue(valueName) as string;

            if (string.IsNullOrWhiteSpace(value))
                return;

            var normalized = value.Replace('/', '\\').TrimEnd('\\');
            candidates.Add(normalized);
        }
        catch (Exception ex)
        {
            _logger.Warning($"Não foi possível ler o registro Steam ({subKey}): {ex.Message}");
        }
    }

    private IEnumerable<string> ParseLibraryFoldersVdf(string vdfPath)
    {
        if (!File.Exists(vdfPath))
            yield break;

        string content;
        try
        {
            content = File.ReadAllText(vdfPath);
        }
        catch (Exception ex)
        {
            _logger.Warning($"Não foi possível ler libraryfolders.vdf: {ex.Message}");
            yield break;
        }

        // Formato moderno: "path" "<caminho>"
        // Formato antigo: "1" "<caminho>"
        foreach (var line in content.Split('\n'))
        {
            var trimmed = line.Trim();
            if (!trimmed.Contains('"', StringComparison.Ordinal))
                continue;

            var isPathLine =
                trimmed.StartsWith("\"path\"", StringComparison.OrdinalIgnoreCase) ||
                IsLegacyLibraryIndexLine(trimmed);

            if (!isPathLine)
                continue;

            var path = ExtractQuotedValue(trimmed);
            if (string.IsNullOrWhiteSpace(path))
                continue;

            var normalized = path.Replace(@"\\", @"\").Replace('/', '\\').TrimEnd('\\');
            if (Directory.Exists(normalized))
                yield return normalized;
        }
    }

    private static bool IsLegacyLibraryIndexLine(string line)
    {
        // Ex.: "1"		"D:\\SteamLibrary"
        if (!line.StartsWith('"'))
            return false;

        var firstClose = line.IndexOf('"', 1);
        if (firstClose <= 1)
            return false;

        var key = line[1..firstClose];
        return int.TryParse(key, out _);
    }

    private static string? ExtractQuotedValue(string line)
    {
        var first = line.IndexOf('"');
        if (first < 0)
            return null;

        var second = line.IndexOf('"', first + 1);
        if (second < 0)
            return null;

        var third = line.IndexOf('"', second + 1);
        if (third < 0)
            return null;

        var fourth = line.IndexOf('"', third + 1);
        if (fourth < 0)
            return null;

        return line[(third + 1)..fourth];
    }
}
