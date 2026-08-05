using System.IO;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class SkyMpDetectionService : ISkyMpDetectionService
{
    private static readonly string[] CandidateFolderNames =
    {
        "build", "dist", "client", "skymp", "SkyMP", "x64", "Release", "Debug"
    };

    private static readonly string[] PreferredExecutableHints =
    {
        "skymp", "SkympClient", "SkyMP", "SkyrimTogether", "client"
    };

    private readonly ILoggingService _logger;

    public SkyMpDetectionService(ILoggingService logger)
    {
        _logger = logger;
    }

    public Task<IReadOnlyList<SkyMpCandidate>> DetectCandidatesAsync(CancellationToken cancellationToken = default)
    {
        return Task.Run(() => DetectCandidates(cancellationToken), cancellationToken);
    }

    public SkyMpCandidate Validate(string? clientPath, string? executablePath, string? workingDirectory = null)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(executablePath))
            {
                return Invalid(clientPath, executablePath, "Executável do SkyMP não configurado.");
            }

            var exeFull = Path.GetFullPath(executablePath.Trim());
            if (!File.Exists(exeFull))
            {
                _logger.Info("Cliente inválido: executável não encontrado.");
                return Invalid(clientPath, exeFull, "Executável não encontrado.");
            }

            var workDir = string.IsNullOrWhiteSpace(workingDirectory)
                ? Path.GetDirectoryName(exeFull)
                : workingDirectory.Trim();

            if (string.IsNullOrWhiteSpace(workDir) || !Directory.Exists(Path.GetFullPath(workDir)))
            {
                _logger.Info("Cliente inválido: diretório de trabalho inexistente.");
                return Invalid(clientPath, exeFull, "Diretório de trabalho inválido.");
            }

            var client = string.IsNullOrWhiteSpace(clientPath)
                ? workDir
                : Path.GetFullPath(clientPath.Trim());

            if (!Directory.Exists(client) && !File.Exists(client))
            {
                return Invalid(client, exeFull, "Pasta do cliente inacessível.");
            }

            // Sem lista canônica de arquivos SkyMP no workspace: validamos executável + dirs.
            _logger.Info("Cliente validado (executável e diretórios). Validação de arquivos essenciais limitada.");
            _logger.Warning("Arquivos essenciais do SkyMP não foram determinados automaticamente neste ambiente.");

            return new SkyMpCandidate
            {
                ClientPath = Directory.Exists(client) ? client : (Path.GetDirectoryName(client) ?? workDir),
                ExecutablePath = exeFull,
                Source = "validated",
                IsValid = true,
                ValidationMessage = "OK"
            };
        }
        catch (Exception ex)
        {
            _logger.Error("Falha ao validar cliente SkyMP.", ex);
            return Invalid(clientPath, executablePath, "Não foi possível validar o cliente SkyMP.");
        }
    }

    private IReadOnlyList<SkyMpCandidate> DetectCandidates(CancellationToken cancellationToken)
    {
        _logger.Info("Detecção do cliente iniciada");
        var results = new List<SkyMpCandidate>();

        try
        {
            foreach (var root in GetSearchRoots())
            {
                cancellationToken.ThrowIfCancellationRequested();
                if (!Directory.Exists(root))
                    continue;

                ScanShallow(root, results, cancellationToken);

                foreach (var folderName in CandidateFolderNames)
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    var nested = Path.Combine(root, folderName);
                    if (Directory.Exists(nested))
                        ScanShallow(nested, results, cancellationToken);
                }
            }
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.Error("Erro durante detecção do cliente SkyMP.", ex);
        }

        return results
            .GroupBy(c => c.ExecutablePath ?? c.ClientPath, StringComparer.OrdinalIgnoreCase)
            .Select(g => g.First())
            .ToList();
    }

    private void ScanShallow(string directory, List<SkyMpCandidate> results, CancellationToken cancellationToken)
    {
        string[] executables;
        try
        {
            executables = Directory.GetFiles(directory, "*.exe", SearchOption.TopDirectoryOnly);
        }
        catch (Exception ex)
        {
            _logger.Warning($"Não foi possível listar executáveis em {directory}: {ex.Message}");
            return;
        }

        foreach (var exe in executables)
        {
            cancellationToken.ThrowIfCancellationRequested();

            var name = Path.GetFileNameWithoutExtension(exe);
            var looksRelevant = PreferredExecutableHints.Any(h =>
                name.Contains(h, StringComparison.OrdinalIgnoreCase));

            // Aceita qualquer .exe em pastas candidatas, mas prioriza nomes relacionados.
            if (!looksRelevant && !IsCandidateFolder(directory))
                continue;

            _logger.Info($"Candidato encontrado: {exe}");

            var validated = Validate(directory, exe, directory);
            results.Add(validated with
            {
                Source = "workspace-scan",
                ValidationMessage = validated.IsValid
                    ? "Candidato encontrado (validação limitada ao executável)."
                    : validated.ValidationMessage
            });
        }
    }

    private static bool IsCandidateFolder(string directory)
    {
        var name = Path.GetFileName(directory.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));
        return CandidateFolderNames.Any(c => string.Equals(c, name, StringComparison.OrdinalIgnoreCase));
    }

    private static IEnumerable<string> GetSearchRoots()
    {
        var roots = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        try
        {
            var cwd = Directory.GetCurrentDirectory();
            roots.Add(cwd);

            var dir = new DirectoryInfo(cwd);
            for (var i = 0; i < 4 && dir is not null; i++)
            {
                roots.Add(dir.FullName);
                dir = dir.Parent;
            }
        }
        catch
        {
            // ignore
        }

        try
        {
            var baseDir = AppContext.BaseDirectory;
            if (!string.IsNullOrWhiteSpace(baseDir))
            {
                roots.Add(baseDir);
                var parent = Directory.GetParent(baseDir);
                if (parent is not null)
                    roots.Add(parent.FullName);
            }
        }
        catch
        {
            // ignore
        }

        return roots;
    }

    private static SkyMpCandidate Invalid(string? clientPath, string? executablePath, string message) => new()
    {
        ClientPath = clientPath ?? string.Empty,
        ExecutablePath = executablePath,
        Source = "validation",
        IsValid = false,
        ValidationMessage = message
    };
}
