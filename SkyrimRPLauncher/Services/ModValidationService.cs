using System.IO;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Models.Mods;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class ModValidationService : IModValidationService
{
    private static readonly JsonSerializerOptions JsonOpts = new() { PropertyNameCaseInsensitive = true };

    private static readonly HashSet<string> AllowedDllPublishers = new(StringComparer.OrdinalIgnoreCase)
    {
        "CrowsRP",
        "Crows RP",
        "authorized-partner"
    };

    public async Task<ModValidationResult> ValidatePackageFileAsync(
        string zipPath, string expectedSha256, long expectedSize, CancellationToken cancellationToken = default)
    {
        if (!File.Exists(zipPath))
            return ModValidationResult.Fail("Pacote ZIP ausente.");

        var info = new FileInfo(zipPath);
        if (info.Length != expectedSize)
            return ModValidationResult.Fail($"Tamanho do pacote divergente: {info.Length} != {expectedSize}.");

        var hash = await ModHashHelper.Sha256FileAsync(zipPath, cancellationToken).ConfigureAwait(false);
        if (!ModHashHelper.EqualsHex(hash, expectedSha256))
            return ModValidationResult.Fail("SHA-256 do pacote incorreto.");

        return ModValidationResult.Ok("Pacote válido.");
    }

    public async Task<ModValidationResult> ValidateExtractedFilesAsync(
        string stagingRoot, ModFileManifest manifest, CancellationToken cancellationToken = default)
    {
        var errors = new List<string>();
        foreach (var entry in manifest.Files)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var rel = ModHashHelper.NormalizeRel(entry.RelativePath);
            if (!ModPackageService.IsSafeRelativePath(rel))
            {
                errors.Add($"Path inseguro: {rel}");
                continue;
            }

            var full = Path.Combine(stagingRoot, rel.Replace('/', Path.DirectorySeparatorChar));
            if (!File.Exists(full))
            {
                if (entry.Required)
                    errors.Add($"Arquivo ausente: {rel}");
                continue;
            }

            if (entry.Mutable)
                continue;

            var info = new FileInfo(full);
            if (entry.Size > 0 && info.Length != entry.Size)
                errors.Add($"Tamanho divergente: {rel}");

            var hash = await ModHashHelper.Sha256FileAsync(full, cancellationToken).ConfigureAwait(false);
            if (!ModHashHelper.EqualsHex(hash, entry.Sha256))
                errors.Add($"SHA-256 divergente: {rel}");

            // Qualquer DLL declarada no manifesto (SKSE plugin ou preloader na raiz)
            // passa pela allowlist de publisher + checagem PE x64.
            if (IsDll(rel))
            {
                var dll = ValidateDllMetadata(entry, full);
                if (!dll.Success)
                    errors.AddRange(dll.Errors);
            }
            else if (IsUnexpectedExecutable(rel))
            {
                errors.Add($"Executável não autorizado: {rel}");
            }
        }

        return errors.Count == 0
            ? ModValidationResult.Ok("Arquivos extraídos válidos.")
            : ModValidationResult.Fail("Validação de arquivos falhou.", errors);
    }

    public async Task<ModValidationResult> ValidateInstalledModAsync(
        string skyrimPath, ModFileManifest manifest, CancellationToken cancellationToken = default)
    {
        var errors = new List<string>();
        foreach (var entry in manifest.Files.Where(f => f.Required && !f.Mutable))
        {
            cancellationToken.ThrowIfCancellationRequested();
            var rel = ModHashHelper.NormalizeRel(entry.RelativePath);
            var full = Path.Combine(skyrimPath, rel.Replace('/', Path.DirectorySeparatorChar));
            if (!File.Exists(full))
            {
                errors.Add($"Ausente na instalação: {rel}");
                continue;
            }

            var hash = await ModHashHelper.Sha256FileAsync(full, cancellationToken).ConfigureAwait(false);
            if (!ModHashHelper.EqualsHex(hash, entry.Sha256))
                errors.Add($"Corrompido: {rel}");
        }

        return errors.Count == 0
            ? ModValidationResult.Ok("Instalação válida.")
            : ModValidationResult.Fail("Instalação inconsistente.", errors);
    }

    public ModValidationResult ValidateCompatibility(
        ModlistManifest modlist, string? skyrimVersion, string? skseVersion, string? skympCommit)
    {
        var errors = new List<string>();

        if (modlist.SupportedSkyrimVersions.Count > 0 && !string.IsNullOrWhiteSpace(skyrimVersion))
        {
            if (!IsVersionSupported(skyrimVersion, modlist.SupportedSkyrimVersions))
                errors.Add($"Skyrim {skyrimVersion} não suportado pela modlist.");
        }

        if (modlist.SupportedSkseVersions.Count > 0 && !string.IsNullOrWhiteSpace(skseVersion))
        {
            if (!IsVersionSupported(skseVersion, modlist.SupportedSkseVersions))
                errors.Add($"SKSE {skseVersion} não suportado pela modlist.");
        }

        if (!string.IsNullOrWhiteSpace(modlist.SupportedSkyMpCommit) &&
            !string.IsNullOrWhiteSpace(skympCommit) &&
            !string.Equals(modlist.SupportedSkyMpCommit, skympCommit, StringComparison.OrdinalIgnoreCase))
        {
            errors.Add("Commit SkyMP incompatível com a modlist.");
        }

        return errors.Count == 0
            ? ModValidationResult.Ok()
            : ModValidationResult.Fail("Incompatibilidade de versões.", errors);
    }

    /// <summary>
    /// Aceita "1.6.1170" vs "1.6.1170.0" e comparação por prefixo de componentes.
    /// </summary>
    public static bool IsVersionSupported(string actual, IEnumerable<string> supported)
    {
        var a = NormalizeGameVersion(actual);
        if (string.IsNullOrEmpty(a))
            return false;

        foreach (var s in supported)
        {
            var n = NormalizeGameVersion(s);
            if (string.IsNullOrEmpty(n))
                continue;
            if (string.Equals(a, n, StringComparison.OrdinalIgnoreCase))
                return true;
            // "1.6.1170.0" bate em allowlist "1.6.1170"
            if (a.StartsWith(n + ".", StringComparison.OrdinalIgnoreCase))
                return true;
            if (n.StartsWith(a + ".", StringComparison.OrdinalIgnoreCase))
                return true;
        }

        return false;
    }

    public static string NormalizeGameVersion(string? version)
    {
        if (string.IsNullOrWhiteSpace(version))
            return string.Empty;

        var cleaned = version.Trim();
        // Remove sufixos tipo "+something" / "-beta"
        var cut = cleaned.IndexOfAny(new[] { '+', ' ', '\t' });
        if (cut >= 0)
            cleaned = cleaned[..cut];

        var parts = cleaned.Split('.', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        // Remove trailing .0: 1.6.1170.0 → 1.6.1170
        while (parts.Length > 3 && parts[^1] == "0")
            parts = parts[..^1];

        return string.Join('.', parts);
    }

    public ModValidationResult ValidateDllMetadata(ModFileEntry entry, string filePath)
    {
        var errors = new List<string>();
        var arch = (entry.Architecture ?? "x64").Trim();
        if (!string.Equals(arch, "x64", StringComparison.OrdinalIgnoreCase))
            errors.Add($"DLL {entry.RelativePath}: architecture deve ser x64.");

        var publisher = (entry.Publisher ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(publisher) || !AllowedDllPublishers.Contains(publisher))
            errors.Add($"DLL {entry.RelativePath}: publisher não autorizado.");

        try
        {
            if (!IsPeX64(filePath))
                errors.Add($"DLL {entry.RelativePath}: PE não é x64.");
        }
        catch (Exception ex)
        {
            errors.Add($"DLL {entry.RelativePath}: falha ao ler PE — {ex.Message}");
        }

        return errors.Count == 0
            ? ModValidationResult.Ok()
            : ModValidationResult.Fail("DLL inválida.", errors);
    }

    public static async Task<ModFileManifest?> LoadManifestFromUrlOrStagingAsync(
        HttpClient http,
        ModDefinition mod,
        string stagingRoot,
        CancellationToken cancellationToken)
    {
        var local = Path.Combine(stagingRoot, "manifest.json");
        if (File.Exists(local))
        {
            var json = await File.ReadAllTextAsync(local, Encoding.UTF8, cancellationToken).ConfigureAwait(false);
            return JsonSerializer.Deserialize<ModFileManifest>(json, JsonOpts);
        }

        if (!string.IsNullOrWhiteSpace(mod.ManifestUrl))
        {
            var json = await http.GetStringAsync(mod.ManifestUrl, cancellationToken).ConfigureAwait(false);
            return JsonSerializer.Deserialize<ModFileManifest>(json, JsonOpts);
        }

        return null;
    }

    private static bool IsDll(string relativePath)
    {
        var rel = ModHashHelper.NormalizeRel(relativePath);
        return rel.EndsWith(".dll", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsUnexpectedExecutable(string relativePath)
    {
        var ext = Path.GetExtension(relativePath);
        // DLLs passam por ValidateDllMetadata (publisher + PE x64), não por este gate.
        return ext.Equals(".exe", StringComparison.OrdinalIgnoreCase) ||
               ext.Equals(".bat", StringComparison.OrdinalIgnoreCase) ||
               ext.Equals(".cmd", StringComparison.OrdinalIgnoreCase) ||
               ext.Equals(".ps1", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsPeX64(string path)
    {
        using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        using var br = new BinaryReader(fs);
        if (br.ReadUInt16() != 0x5A4D) // MZ
            return false;
        fs.Seek(0x3C, SeekOrigin.Begin);
        var peOffset = br.ReadInt32();
        fs.Seek(peOffset, SeekOrigin.Begin);
        if (br.ReadUInt32() != 0x00004550) // PE\0\0
            return false;
        var machine = br.ReadUInt16();
        return machine == 0x8664; // AMD64
    }
}
