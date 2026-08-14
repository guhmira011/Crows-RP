using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using SkyrimRPLauncher.Models.Mods;
using SkyrimRPLauncher.Services;
using Xunit;

namespace SkyrimRPLauncher.Tests;

public sealed class ModValidationDllTests
{
    [Fact]
    public async Task ValidateExtracted_allows_root_preloader_dll_with_publisher()
    {
        var root = Path.Combine(Path.GetTempPath(), "mod-dll-" + Guid.NewGuid().ToString("N"));
        var src = Path.Combine(root, "src");
        Directory.CreateDirectory(src);

        // Minimal PE x64 DLL stub (MZ + PE + machine AMD64) is heavy; copy a real tiny system dll if available
        // Prefer Engine Fixes preloader from mods-src when present.
        var preloader = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "mods-src", "engine-fixes", "d3dx9_42.dll"));
        if (!File.Exists(preloader))
        {
            // Skip gracefully if workspace layout differs in CI
            return;
        }

        var destDll = Path.Combine(src, "d3dx9_42.dll");
        File.Copy(preloader, destDll);
        var bytes = await File.ReadAllBytesAsync(destDll);
        var sha = Convert.ToHexString(SHA256.HashData(bytes));

        var zipPath = Path.Combine(root, "package.zip");
        ZipFile.CreateFromDirectory(src, zipPath);

        var manifest = new ModFileManifest
        {
            ModId = "engine-fixes",
            Version = "7.0.20",
            Files =
            {
                new ModFileEntry
                {
                    RelativePath = "d3dx9_42.dll",
                    Size = bytes.Length,
                    Sha256 = sha,
                    Required = true,
                    Architecture = "x64",
                    Publisher = "authorized-partner"
                }
            }
        };

        var staging = Path.Combine(root, "staging");
        var extract = await new ModPackageService().ExtractSafeAsync(zipPath, staging, manifest);
        Assert.True(extract.Success, extract.Error);

        var v = await new ModValidationService().ValidateExtractedFilesAsync(staging, manifest);
        Assert.True(v.Success, string.Join("; ", v.Errors));

        try { Directory.Delete(root, true); } catch { /* ignore */ }
    }

    [Fact]
    public async Task ValidateExtracted_rejects_skse_dll_without_publisher()
    {
        var root = Path.Combine(Path.GetTempPath(), "mod-dll-bad-" + Guid.NewGuid().ToString("N"));
        var src = Path.Combine(root, "src", "Data", "SKSE", "Plugins");
        Directory.CreateDirectory(src);

        var preloader = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "mods-src", "engine-fixes", "d3dx9_42.dll"));
        if (!File.Exists(preloader))
            return;

        var destDll = Path.Combine(src, "EngineFixes.dll");
        File.Copy(preloader, destDll);
        var bytes = await File.ReadAllBytesAsync(destDll);
        var sha = Convert.ToHexString(SHA256.HashData(bytes));

        var zipPath = Path.Combine(root, "package.zip");
        ZipFile.CreateFromDirectory(Path.Combine(root, "src"), zipPath);

        var manifest = new ModFileManifest
        {
            Files =
            {
                new ModFileEntry
                {
                    RelativePath = "Data/SKSE/Plugins/EngineFixes.dll",
                    Size = bytes.Length,
                    Sha256 = sha,
                    Required = true,
                    Architecture = "x64"
                    // publisher missing
                }
            }
        };

        var staging = Path.Combine(root, "staging");
        Assert.True((await new ModPackageService().ExtractSafeAsync(zipPath, staging, manifest)).Success);
        var v = await new ModValidationService().ValidateExtractedFilesAsync(staging, manifest);
        Assert.False(v.Success);
        Assert.Contains(v.Errors, e => e.Contains("publisher", StringComparison.OrdinalIgnoreCase));

        try { Directory.Delete(root, true); } catch { /* ignore */ }
    }
}
