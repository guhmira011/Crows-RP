using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Models.Mods;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class ModDownloadService : IModDownloadService
{
    public const long DefaultMaxPackageBytes = 2L * 1024 * 1024 * 1024; // 2 GiB
    private const int MaxRetries = 4;

    private readonly HttpClient _http;
    private readonly ILoggingService _logger;

    public ModDownloadService(IHttpClientFactory httpClientFactory, ILoggingService logger)
    {
        _http = httpClientFactory.CreateClient("CrowsRpModlist");
        _logger = logger;
    }

    public async Task<ModDownloadResult> DownloadAsync(
        string url,
        string destinationPath,
        string expectedSha256,
        long expectedSize,
        IProgress<ModSyncProgress>? progress = null,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(url))
            return ModDownloadResult.Fail("URL de pacote ausente.");

        if (expectedSize <= 0 || expectedSize > DefaultMaxPackageBytes)
            return ModDownloadResult.Fail("Tamanho de pacote inválido ou acima do limite.");

        if (File.Exists(destinationPath))
        {
            var existingHash = await ModHashHelper.Sha256FileAsync(destinationPath, cancellationToken)
                .ConfigureAwait(false);
            if (ModHashHelper.EqualsHex(existingHash, expectedSha256) &&
                new FileInfo(destinationPath).Length == expectedSize)
            {
                return ModDownloadResult.Ok(destinationPath, fromCache: true);
            }

            File.Delete(destinationPath);
        }

        EnsureDiskSpace(Path.GetDirectoryName(destinationPath)!, expectedSize);
        EnsureAllowedUrl(url);

        var tempPath = destinationPath + ".download";
        Directory.CreateDirectory(Path.GetDirectoryName(destinationPath)!);

        Exception? last = null;
        for (var attempt = 0; attempt < MaxRetries; attempt++)
        {
            cancellationToken.ThrowIfCancellationRequested();
            try
            {
                if (attempt > 0)
                {
                    var delay = TimeSpan.FromSeconds(Math.Pow(2, attempt));
                    await Task.Delay(delay, cancellationToken).ConfigureAwait(false);
                }

                await DownloadOnceAsync(
                    url, tempPath, expectedSize, progress, cancellationToken).ConfigureAwait(false);

                var hash = await ModHashHelper.Sha256FileAsync(tempPath, cancellationToken).ConfigureAwait(false);
                if (!ModHashHelper.EqualsHex(hash, expectedSha256))
                {
                    File.Delete(tempPath);
                    return ModDownloadResult.Fail("SHA-256 do pacote não confere.");
                }

                var len = new FileInfo(tempPath).Length;
                if (len != expectedSize)
                {
                    File.Delete(tempPath);
                    return ModDownloadResult.Fail($"Content-Length/tamanho divergente: {len} != {expectedSize}.");
                }

                if (File.Exists(destinationPath))
                    File.Delete(destinationPath);
                File.Move(tempPath, destinationPath);
                return ModDownloadResult.Ok(destinationPath);
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch (Exception ex)
            {
                last = ex;
                _logger.Warning($"Download tentativa {attempt + 1}/{MaxRetries} falhou: {ex.Message}");
                try
                {
                    if (File.Exists(tempPath) && new FileInfo(tempPath).Length == 0)
                        File.Delete(tempPath);
                }
                catch { /* ignore */ }
            }
        }

        return ModDownloadResult.Fail(last?.Message ?? "Download falhou após retentativas.");
    }

    private async Task DownloadOnceAsync(
        string url,
        string tempPath,
        long expectedSize,
        IProgress<ModSyncProgress>? progress,
        CancellationToken cancellationToken)
    {
        long existing = 0;
        if (File.Exists(tempPath))
            existing = new FileInfo(tempPath).Length;

        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        if (existing > 0 && existing < expectedSize)
            request.Headers.Range = new RangeHeaderValue(existing, null);

        using var response = await _http.SendAsync(
            request, HttpCompletionOption.ResponseHeadersRead, cancellationToken).ConfigureAwait(false);

        if (response.RequestMessage?.RequestUri is { } finalUri)
            EnsureAllowedHost(finalUri);

        if (existing > 0 && response.StatusCode == System.Net.HttpStatusCode.RequestedRangeNotSatisfiable)
        {
            File.Delete(tempPath);
            existing = 0;
        }

        response.EnsureSuccessStatusCode();

        if (response.Content.Headers.ContentLength is long cl && existing == 0 && cl != expectedSize)
            throw new InvalidOperationException($"Content-Length {cl} != esperado {expectedSize}.");

        var append = existing > 0 && response.StatusCode == System.Net.HttpStatusCode.PartialContent;
        await using var fs = new FileStream(
            tempPath,
            append ? FileMode.Append : FileMode.Create,
            FileAccess.Write,
            FileShare.None,
            1024 * 128,
            useAsync: true);

        await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
        var buffer = new byte[1024 * 128];
        long downloaded = existing;
        var sw = Stopwatch.StartNew();
        long lastReport = 0;

        while (true)
        {
            var read = await stream.ReadAsync(buffer.AsMemory(0, buffer.Length), cancellationToken)
                .ConfigureAwait(false);
            if (read <= 0)
                break;

            await fs.WriteAsync(buffer.AsMemory(0, read), cancellationToken).ConfigureAwait(false);
            downloaded += read;

            if (downloaded > expectedSize)
                throw new InvalidOperationException("Download excedeu o tamanho esperado.");

            if (progress is not null && sw.ElapsedMilliseconds - lastReport > 200)
            {
                lastReport = sw.ElapsedMilliseconds;
                var bps = sw.Elapsed.TotalSeconds > 0 ? downloaded / sw.Elapsed.TotalSeconds : 0;
                var remaining = bps > 0 ? TimeSpan.FromSeconds((expectedSize - downloaded) / bps) : (TimeSpan?)null;
                progress.Report(new ModSyncProgress
                {
                    State = ModSyncUiState.Downloading,
                    BytesDownloaded = downloaded,
                    TotalDownloadBytes = expectedSize,
                    BytesPerSecond = bps,
                    EstimatedRemaining = remaining,
                    Percent = expectedSize > 0 ? 100.0 * downloaded / expectedSize : 0,
                    Message = "Baixando pacote…"
                });
            }
        }
    }

    private static void EnsureDiskSpace(string directory, long needed)
    {
        Directory.CreateDirectory(directory);
        var root = Path.GetPathRoot(Path.GetFullPath(directory));
        if (string.IsNullOrWhiteSpace(root))
            return;

        var drive = new DriveInfo(root);
        // margem 64 MiB
        if (drive.AvailableFreeSpace < needed + 64L * 1024 * 1024)
            throw new IOException("Espaço em disco insuficiente para o download.");
    }

    private static void EnsureAllowedUrl(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri))
            throw new InvalidOperationException("URL de pacote inválida.");
        EnsureAllowedHost(uri);
    }

    private static void EnsureAllowedHost(Uri uri)
    {
        var allowed = new Uri(ProductionEndpoints.ModlistFeed.TrimEnd('/') + "/");
        if (!string.Equals(uri.Host, allowed.Host, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException($"Host CDN não autorizado: {uri.Host}");
    }
}
