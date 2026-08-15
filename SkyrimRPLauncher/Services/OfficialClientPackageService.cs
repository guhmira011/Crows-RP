using System.IO;
using System.IO.Compression;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class OfficialClientPackageService : IOfficialClientPackageService
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNameCaseInsensitive = true,
        WriteIndented = true
    };

    private readonly HttpClient _http;
    private readonly ILoggingService _logger;

    public OfficialClientPackageService(IHttpClientFactory httpClientFactory, ILoggingService logger)
    {
        _http = httpClientFactory.CreateClient("CrowsRpClientPackage");
        _logger = logger;
    }

    public async Task<OfficialPackageValidationResult> ValidateOfficialClientPackageAsync(
        string? officialRoot = null,
        CancellationToken cancellationToken = default)
    {
        var root = string.IsNullOrWhiteSpace(officialRoot)
            ? ClientProfilePaths.OfficialCurrent
            : officialRoot;
        return await Task.Run(
            () => ClientManifestValidator.ValidateOfficialClientPackage(root, requiredOnly: false, cancellationToken),
            cancellationToken).ConfigureAwait(false);
    }

    public async Task<OfficialPackageEnsureResult> EnsureOfficialPackageAsync(
        CancellationToken cancellationToken = default)
    {
        ClientProfilePaths.EnsureDirectories();
        Directory.CreateDirectory(ClientProfilePaths.DownloadsRoot);
        Directory.CreateDirectory(ClientProfilePaths.OfficialRoot);

        try
        {
            var current = ClientProfilePaths.OfficialCurrent;
            var localOk = false;
            string? localVersion = null;

            if (File.Exists(Path.Combine(current, "manifest.json")))
            {
                var validation = await ValidateOfficialClientPackageAsync(current, cancellationToken)
                    .ConfigureAwait(false);
                if (validation.Success)
                {
                    localOk = true;
                    localVersion = ReadLocalMeta(current)?.Version;
                    _logger.Info($"Pacote oficial local OK version={localVersion ?? "(sem meta)"}");
                }
                else
                {
                    _logger.Warning(
                        "Pacote oficial local inconsistente — será rebaixado. " +
                        string.Join("; ", validation.Errors.Take(5)));
                }
            }

            RemoteClientPackageInfo remote;
            try
            {
                Exception? lastError = null;
                remote = null!;
                const int maxAttempts = 3;
                for (var attempt = 1; attempt <= maxAttempts; attempt++)
                {
                    try
                    {
                        remote = await FetchRemotePackageInfoAsync(cancellationToken).ConfigureAwait(false);
                        lastError = null;
                        break;
                    }
                    catch (Exception attemptEx) when (attempt < maxAttempts)
                    {
                        lastError = attemptEx;
                        _logger.Warning($"Falha ao consultar feed remoto (tentativa {attempt}/{maxAttempts}): {attemptEx.Message}");
                        await Task.Delay(TimeSpan.FromSeconds(attempt), cancellationToken).ConfigureAwait(false);
                    }
                }
                if (lastError is not null)
                {
                    throw lastError;
                }
            }
            catch (Exception ex) when (localOk)
            {
                _logger.Warning($"Feed remoto indisponível; usando pacote local válido. {ex.Message}");
                return new OfficialPackageEnsureResult
                {
                    Success = true,
                    Message = "Cliente oficial pronto (cache local).",
                    OfficialRoot = current,
                    PackageVersion = localVersion,
                    Downloaded = false
                };
            }
            catch (Exception ex)
            {
                _logger.Error("Não foi possível obter metadados do cliente oficial.", ex);
                return FailEnsure(
                    "Não foi possível obter o cliente oficial. Verifique a conexão e tente novamente.",
                    ex.Message);
            }

            if (localOk)
            {
                if (string.IsNullOrWhiteSpace(localVersion))
                {
                    // Migração: pacote válido sem package-meta — anexa meta remota sem redownload.
                    WriteLocalMeta(current, remote);
                    return new OfficialPackageEnsureResult
                    {
                        Success = true,
                        Message = "Cliente oficial pronto.",
                        OfficialRoot = current,
                        PackageVersion = remote.Version,
                        Downloaded = false
                    };
                }

                if (string.Equals(localVersion, remote.Version, StringComparison.OrdinalIgnoreCase))
                {
                    return new OfficialPackageEnsureResult
                    {
                        Success = true,
                        Message = "Cliente oficial atualizado.",
                        OfficialRoot = current,
                        PackageVersion = localVersion,
                        Downloaded = false
                    };
                }
            }

            // local ausente, inválido ou versão diferente → download
            _logger.Info(
                $"Baixando cliente oficial version={remote.Version} file={remote.FileName} size={remote.Size}");

            var zipPath = await DownloadZipAsync(remote, cancellationToken).ConfigureAwait(false);
            try
            {
                var zipHash = ComputeFileSha256(zipPath);
                if (!string.Equals(zipHash, remote.Sha256.Trim(), StringComparison.OrdinalIgnoreCase))
                {
                    return FailEnsure(
                        "Não foi possível obter o cliente oficial. Verifique a conexão e tente novamente.",
                        $"zip sha256 {zipHash} != {remote.Sha256}");
                }

                if (remote.Size > 0)
                {
                    var zipSize = new FileInfo(zipPath).Length;
                    if (zipSize != remote.Size)
                    {
                        return FailEnsure(
                            "Não foi possível obter o cliente oficial. Verifique a conexão e tente novamente.",
                            $"zip size {zipSize} != {remote.Size}");
                    }
                }

                var staging = Path.Combine(
                    ClientProfilePaths.OfficialRoot,
                    "staging-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + "-" + Guid.NewGuid().ToString("N")[..8]);

                if (Directory.Exists(staging))
                    Directory.Delete(staging, recursive: true);
                Directory.CreateDirectory(staging);

                ZipFile.ExtractToDirectory(zipPath, staging);

                // Zip pode ter raiz única "content/" ou arquivos na raiz
                var contentRoot = ResolveExtractedContentRoot(staging);
                var validation = ClientManifestValidator.ValidateOfficialClientPackage(
                    contentRoot, requiredOnly: false, cancellationToken);
                if (!validation.Success)
                {
                    TryDeleteDir(staging);
                    return FailEnsure(
                        "Não foi possível obter o cliente oficial. Verifique a conexão e tente novamente.",
                        validation.Errors.ToArray());
                }

                // Swap atômico: current → previous, staging/content → current
                SwapOfficial(contentRoot, staging);

                WriteLocalMeta(ClientProfilePaths.OfficialCurrent, remote);

                var finalCheck = await ValidateOfficialClientPackageAsync(
                    ClientProfilePaths.OfficialCurrent, cancellationToken).ConfigureAwait(false);
                if (!finalCheck.Success)
                {
                    return FailEnsure(
                        "Não foi possível obter o cliente oficial. Verifique a conexão e tente novamente.",
                        finalCheck.Errors.ToArray());
                }

                _logger.Info($"Cliente oficial instalado version={remote.Version}");
                return new OfficialPackageEnsureResult
                {
                    Success = true,
                    Message = "Cliente oficial baixado e validado.",
                    OfficialRoot = ClientProfilePaths.OfficialCurrent,
                    PackageVersion = remote.Version,
                    Downloaded = true
                };
            }
            finally
            {
                TryDeleteFile(zipPath);
            }
        }
        catch (OperationCanceledException)
        {
            return FailEnsure("Download do cliente oficial cancelado.");
        }
        catch (Exception ex)
        {
            _logger.Error("Falha ao garantir pacote oficial do cliente.", ex);
            return FailEnsure(
                "Não foi possível obter o cliente oficial. Verifique a conexão e tente novamente.",
                ex.Message);
        }
    }

    private async Task<RemoteClientPackageInfo> FetchRemotePackageInfoAsync(CancellationToken ct)
    {
        var url = ProductionEndpoints.ClientPackageFeed.TrimEnd('/') + "/package.json";
        using var res = await _http.GetAsync(url, ct).ConfigureAwait(false);
        res.EnsureSuccessStatusCode();
        await using var stream = await res.Content.ReadAsStreamAsync(ct).ConfigureAwait(false);
        var info = await JsonSerializer.DeserializeAsync<RemoteClientPackageInfo>(stream, JsonOpts, ct)
            .ConfigureAwait(false);
        if (info is null ||
            string.IsNullOrWhiteSpace(info.Version) ||
            string.IsNullOrWhiteSpace(info.FileName) ||
            string.IsNullOrWhiteSpace(info.Sha256))
        {
            throw new InvalidDataException("package.json remoto incompleto.");
        }

        info.Sha256 = info.Sha256.Trim().ToUpperInvariant();
        return info;
    }

    private async Task<string> DownloadZipAsync(RemoteClientPackageInfo remote, CancellationToken ct)
    {
        var url = ProductionEndpoints.ClientPackageFeed.TrimEnd('/') + "/" + remote.FileName.TrimStart('/');
        var dest = Path.Combine(
            ClientProfilePaths.DownloadsRoot,
            $"{Path.GetFileNameWithoutExtension(remote.FileName)}-{Guid.NewGuid():N}.zip.download");

        await using (var remoteStream = await _http.GetStreamAsync(url, ct).ConfigureAwait(false))
        await using (var file = new FileStream(
                         dest, FileMode.Create, FileAccess.Write, FileShare.None, 1024 * 128, FileOptions.Asynchronous))
        {
            await remoteStream.CopyToAsync(file, ct).ConfigureAwait(false);
            await file.FlushAsync(ct).ConfigureAwait(false);
        }

        var final = Path.Combine(ClientProfilePaths.DownloadsRoot, remote.FileName);
        if (File.Exists(final))
            File.Delete(final);
        File.Move(dest, final);
        return final;
    }

    private void SwapOfficial(string contentRoot, string stagingDir)
    {
        var current = ClientProfilePaths.OfficialCurrent;
        var previous = ClientProfilePaths.OfficialPrevious;
        var incoming = Path.Combine(ClientProfilePaths.OfficialRoot, "incoming-" + Guid.NewGuid().ToString("N")[..8]);

        // Mover contentRoot para incoming se não for o próprio staging
        if (!string.Equals(Path.GetFullPath(contentRoot), Path.GetFullPath(incoming), StringComparison.OrdinalIgnoreCase))
        {
            if (Directory.Exists(incoming))
                Directory.Delete(incoming, recursive: true);

            if (string.Equals(
                    Path.GetFullPath(contentRoot),
                    Path.GetFullPath(stagingDir),
                    StringComparison.OrdinalIgnoreCase))
            {
                Directory.Move(stagingDir, incoming);
            }
            else
            {
                Directory.Move(contentRoot, incoming);
                TryDeleteDir(stagingDir);
            }
        }

        if (Directory.Exists(previous))
            TryDeleteDir(previous);

        if (Directory.Exists(current) && Directory.EnumerateFileSystemEntries(current).Any())
        {
            Directory.Move(current, previous);
        }
        else if (Directory.Exists(current))
        {
            TryDeleteDir(current);
        }

        Directory.Move(incoming, current);
        _logger.Info($"Swap official: current={current} previous={(Directory.Exists(previous) ? previous : "(none)")}");
    }

    private static string ResolveExtractedContentRoot(string staging)
    {
        if (File.Exists(Path.Combine(staging, "manifest.json")))
            return staging;

        var dirs = Directory.GetDirectories(staging);
        foreach (var d in dirs)
        {
            if (File.Exists(Path.Combine(d, "manifest.json")))
                return d;
        }

        // fallback: primeira pasta com Data/
        foreach (var d in dirs)
        {
            if (Directory.Exists(Path.Combine(d, "Data")))
                return d;
        }

        return staging;
    }

    private static LocalClientPackageMeta? ReadLocalMeta(string officialRoot)
    {
        var path = Path.Combine(officialRoot, "package-meta.json");
        if (!File.Exists(path))
            return null;
        try
        {
            return JsonSerializer.Deserialize<LocalClientPackageMeta>(
                File.ReadAllText(path, Encoding.UTF8), JsonOpts);
        }
        catch
        {
            return null;
        }
    }

    private static void WriteLocalMeta(string officialRoot, RemoteClientPackageInfo remote)
    {
        var meta = new LocalClientPackageMeta
        {
            PackageId = remote.PackageId,
            Version = remote.Version,
            Sha256 = remote.Sha256,
            SkympCommit = remote.SkympCommit,
            InstalledAtUtc = DateTime.UtcNow.ToString("o")
        };
        File.WriteAllText(
            Path.Combine(officialRoot, "package-meta.json"),
            JsonSerializer.Serialize(meta, JsonOpts),
            new UTF8Encoding(false));
    }

    private static string ComputeFileSha256(string path)
    {
        using var stream = File.OpenRead(path);
        return Convert.ToHexString(SHA256.HashData(stream));
    }

    private static OfficialPackageEnsureResult FailEnsure(string message, params string[] errors) =>
        new()
        {
            Success = false,
            Message = message,
            Errors = errors.Length == 0 ? new[] { message } : errors
        };

    private static void TryDeleteFile(string path)
    {
        try
        {
            if (File.Exists(path))
                File.Delete(path);
        }
        catch
        {
            // best-effort
        }
    }

    private static void TryDeleteDir(string path)
    {
        try
        {
            if (Directory.Exists(path))
                Directory.Delete(path, recursive: true);
        }
        catch
        {
            // best-effort
        }
    }
}
