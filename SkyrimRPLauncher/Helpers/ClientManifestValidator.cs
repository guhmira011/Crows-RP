using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using SkyrimRPLauncher.Models;

namespace SkyrimRPLauncher.Helpers;

/// <summary>Validação compartilhada de manifesto vs árvore no disco.</summary>
public static class ClientManifestValidator
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNameCaseInsensitive = true
    };

    public static List<ClientManifestEntry> LoadStaticEntries(string officialRoot)
    {
        var path = Path.Combine(officialRoot, "manifest.json");
        if (!File.Exists(path))
            return new List<ClientManifestEntry>();

        var json = File.ReadAllText(path, Encoding.UTF8);
        using var doc = JsonDocument.Parse(json);
        List<ClientManifestEntry> entries;
        if (doc.RootElement.ValueKind == JsonValueKind.Array)
            entries = JsonSerializer.Deserialize<List<ClientManifestEntry>>(json, JsonOpts) ?? new();
        else
            entries = JsonSerializer.Deserialize<ClientManifestDocument>(json, JsonOpts)?.Files ?? new();

        return entries
            .Where(e => !string.IsNullOrWhiteSpace(e.RelativeDestination))
            .Select(e =>
            {
                e.RelativeDestination = NormalizeRel(e.RelativeDestination);
                e.Sha256 = (e.Sha256 ?? string.Empty).Trim().ToUpperInvariant();
                return e;
            })
            .Where(e => !string.Equals(e.RelativeDestination, "manifest.json", StringComparison.OrdinalIgnoreCase))
            .Where(e => !e.IsDynamic)
            .ToList();
    }

    public static OfficialPackageValidationResult ValidateOfficialClientPackage(
        string officialRoot,
        bool requiredOnly = false,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(officialRoot) || !Directory.Exists(officialRoot))
        {
            return new OfficialPackageValidationResult
            {
                Success = false,
                Message = "Pasta do pacote oficial ausente.",
                Errors = new[] { "officialRoot missing" }
            };
        }

        var manifestPath = Path.Combine(officialRoot, "manifest.json");
        if (!File.Exists(manifestPath))
        {
            return new OfficialPackageValidationResult
            {
                Success = false,
                Message = "manifest.json ausente no pacote oficial.",
                Errors = new[] { "manifest.json" }
            };
        }

        List<ClientManifestEntry> entries;
        try
        {
            entries = LoadStaticEntries(officialRoot);
        }
        catch (Exception ex)
        {
            return new OfficialPackageValidationResult
            {
                Success = false,
                Message = "Manifesto oficial inválido.",
                Errors = new[] { ex.Message }
            };
        }

        if (entries.Count == 0)
        {
            return new OfficialPackageValidationResult
            {
                Success = false,
                Message = "Manifesto oficial vazio.",
                Errors = new[] { "no static entries" }
            };
        }

        var errors = ValidateTree(officialRoot, entries, requiredOnly, cancellationToken);
        if (errors.Count > 0)
        {
            return new OfficialPackageValidationResult
            {
                Success = false,
                Message = "Pacote oficial inconsistente (hash/tamanho).",
                Errors = errors
            };
        }

        return new OfficialPackageValidationResult
        {
            Success = true,
            Message = "Pacote oficial válido."
        };
    }

    public static List<string> ValidateTree(
        string root,
        List<ClientManifestEntry> entries,
        bool requiredOnly,
        CancellationToken ct)
    {
        var errors = new List<string>();
        foreach (var e in entries)
        {
            ct.ThrowIfCancellationRequested();
            if (requiredOnly && !e.Required)
                continue;
            if (!IsSafeRelative(e.RelativeDestination))
            {
                errors.Add($"{e.RelativeDestination}: caminho inseguro");
                continue;
            }

            var path = Path.Combine(root, e.RelativeDestination);
            if (!IsUnderRoot(path, root))
            {
                errors.Add($"{e.RelativeDestination}: fora da raiz");
                continue;
            }

            if (!File.Exists(path))
            {
                errors.Add($"{e.RelativeDestination}: ausente");
                continue;
            }

            try
            {
                var size = new FileInfo(path).Length;
                if (size != e.Size)
                {
                    errors.Add($"{e.RelativeDestination}: tamanho {size} != {e.Size}");
                    continue;
                }

                var hash = ComputeSha256(path);
                if (!string.Equals(hash, e.Sha256, StringComparison.OrdinalIgnoreCase))
                    errors.Add($"{e.RelativeDestination}: hash {hash} != {e.Sha256}");
            }
            catch (Exception ex)
            {
                errors.Add($"{e.RelativeDestination}: corrompido ({ex.Message})");
            }
        }

        return errors;
    }

    public static string NormalizeRel(string rel) =>
        rel.Replace('/', Path.DirectorySeparatorChar).TrimStart('\\', '/');

    public static bool IsSafeRelative(string rel)
    {
        if (string.IsNullOrWhiteSpace(rel)) return false;
        if (Path.IsPathRooted(rel)) return false;
        if (rel.Contains("..", StringComparison.Ordinal)) return false;
        if (rel.Length >= 2 && char.IsLetter(rel[0]) && rel[1] == ':') return false;
        return true;
    }

    public static bool IsUnderRoot(string path, string root)
    {
        var full = Path.GetFullPath(path);
        var rootFull = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar)
                       + Path.DirectorySeparatorChar;
        return full.StartsWith(rootFull, StringComparison.OrdinalIgnoreCase)
               || string.Equals(
                   full.TrimEnd(Path.DirectorySeparatorChar),
                   rootFull.TrimEnd(Path.DirectorySeparatorChar),
                   StringComparison.OrdinalIgnoreCase);
    }

    public static string ComputeSha256(string path)
    {
        using var stream = File.OpenRead(path);
        return Convert.ToHexString(SHA256.HashData(stream));
    }

    public static string ComputeSha256Bytes(byte[] data) =>
        Convert.ToHexString(SHA256.HashData(data));
}
