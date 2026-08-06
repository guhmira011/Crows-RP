using System.IO;
using System.IO.Compression;
using System.Text.RegularExpressions;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models.Mods;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class ModPackageService : IModPackageService
{
    public const long MaxUncompressedBytes = 4L * 1024 * 1024 * 1024; // 4 GiB
    public const int MaxEntryCount = 50_000;
    public const double MaxCompressionRatio = 200.0;

    private static readonly HashSet<string> ReservedNames = new(StringComparer.OrdinalIgnoreCase)
    {
        "CON", "PRN", "AUX", "NUL",
        "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
        "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9"
    };

    public Task<string?> TryGetCachedPackageAsync(
        string modId, string version, string sha256, CancellationToken cancellationToken = default)
    {
        ModSyncPaths.EnsureDirectories();
        var path = ModSyncPaths.PackageCachePath(modId, version, sha256);
        if (!File.Exists(path))
            return Task.FromResult<string?>(null);

        return Task.Run(async () =>
        {
            var hash = await ModHashHelper.Sha256FileAsync(path, cancellationToken).ConfigureAwait(false);
            return ModHashHelper.EqualsHex(hash, sha256) ? path : null;
        }, cancellationToken);
    }

    public async Task StorePackageInCacheAsync(
        string sourceZipPath, string modId, string version, string sha256, CancellationToken cancellationToken = default)
    {
        ModSyncPaths.EnsureDirectories();
        var dest = ModSyncPaths.PackageCachePath(modId, version, sha256);
        Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
        if (string.Equals(Path.GetFullPath(sourceZipPath), Path.GetFullPath(dest), StringComparison.OrdinalIgnoreCase))
            return;

        var tmp = dest + ".tmp";
        await using (var src = new FileStream(sourceZipPath, FileMode.Open, FileAccess.Read, FileShare.Read, 1024 * 128, true))
        await using (var dst = new FileStream(tmp, FileMode.Create, FileAccess.Write, FileShare.None, 1024 * 128, true))
        {
            await src.CopyToAsync(dst, cancellationToken).ConfigureAwait(false);
        }

        if (File.Exists(dest))
            File.Delete(dest);
        File.Move(tmp, dest);
    }

    public Task<ModExtractResult> ExtractSafeAsync(
        string zipPath,
        string stagingRoot,
        ModFileManifest? expectedManifest,
        CancellationToken cancellationToken = default)
    {
        return Task.Run(() => ExtractSafe(zipPath, stagingRoot, expectedManifest, cancellationToken), cancellationToken);
    }

    private static ModExtractResult ExtractSafe(
        string zipPath,
        string stagingRoot,
        ModFileManifest? expectedManifest,
        CancellationToken cancellationToken)
    {
        if (!File.Exists(zipPath))
            return ModExtractResult.Fail("ZIP ausente.");

        Directory.CreateDirectory(stagingRoot);
        var stagingFull = Path.GetFullPath(stagingRoot);
        var extracted = new List<string>();
        long totalUncompressed = 0;

        try
        {
            using var archive = ZipFile.OpenRead(zipPath);
            if (archive.Entries.Count > MaxEntryCount)
                return ModExtractResult.Fail("ZIP com entradas demais (possível zip bomb).");

            var compressed = new FileInfo(zipPath).Length;
            long declared = archive.Entries.Sum(e => e.Length);
            if (compressed > 0 && declared / (double)compressed > MaxCompressionRatio)
                return ModExtractResult.Fail("Taxa de compressão suspeita (possível zip bomb).");

            foreach (var entry in archive.Entries)
            {
                cancellationToken.ThrowIfCancellationRequested();
                if (string.IsNullOrEmpty(entry.Name))
                    continue; // directory

                var rel = ModHashHelper.NormalizeRel(entry.FullName);
                if (!IsSafeRelativePath(rel))
                    return ModExtractResult.Fail($"Path inseguro no ZIP: {entry.FullName}");

                totalUncompressed += entry.Length;
                if (totalUncompressed > MaxUncompressedBytes)
                    return ModExtractResult.Fail("ZIP excede limite de descompressão.");

                var dest = Path.GetFullPath(Path.Combine(stagingFull, rel.Replace('/', Path.DirectorySeparatorChar)));
                if (!dest.StartsWith(stagingFull, StringComparison.OrdinalIgnoreCase))
                    return ModExtractResult.Fail($"Path fora do staging: {entry.FullName}");

                Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
                entry.ExtractToFile(dest, overwrite: true);

                // Bloquear reparse points / junctions criados
                var attr = File.GetAttributes(dest);
                if ((attr & FileAttributes.ReparsePoint) != 0)
                {
                    File.Delete(dest);
                    return ModExtractResult.Fail($"Symlink/junction bloqueado: {rel}");
                }

                extracted.Add(rel);
            }

            if (expectedManifest is not null)
            {
                var expected = expectedManifest.Files
                    .Select(f => ModHashHelper.NormalizeRel(f.RelativePath))
                    .ToHashSet(StringComparer.OrdinalIgnoreCase);
                foreach (var f in expectedManifest.Files.Where(f => f.Required))
                {
                    var rel = ModHashHelper.NormalizeRel(f.RelativePath);
                    if (!extracted.Any(e => string.Equals(e, rel, StringComparison.OrdinalIgnoreCase)))
                        return ModExtractResult.Fail($"Arquivo obrigatório ausente no ZIP: {rel}");
                }
            }

            return ModExtractResult.Ok(stagingFull, extracted);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            return ModExtractResult.Fail("Falha ao extrair ZIP: " + ex.Message);
        }
    }

    public static bool IsSafeRelativePath(string relativePath)
    {
        var rel = ModHashHelper.NormalizeRel(relativePath);
        if (string.IsNullOrWhiteSpace(rel))
            return false;
        if (Path.IsPathRooted(rel))
            return false;
        if (rel.Contains("..", StringComparison.Ordinal))
            return false;
        if (rel.StartsWith("/", StringComparison.Ordinal) || rel.StartsWith("\\", StringComparison.Ordinal))
            return false;
        if (Regex.IsMatch(rel, @"^[A-Za-z]:"))
            return false;

        foreach (var segment in rel.Split('/'))
        {
            if (string.IsNullOrWhiteSpace(segment) || segment is "." or "..")
                return false;
            var name = Path.GetFileNameWithoutExtension(segment);
            if (ReservedNames.Contains(name))
                return false;
        }

        return true;
    }
}
