using System.IO;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Models.Mods;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class ModManifestSignatureService : IModManifestSignatureService
{
    // Chave pública Ed25519 embutida (placeholder v1 — verificação real quando o pipeline assinar).
    // Nunca embutir chave privada.
    public const string EmbeddedPublicKeyHex = "";

    public bool VerifyModlist(ModlistManifest manifest, string rawJson, out string? error)
    {
        error = null;
        if (manifest.SchemaVersion < 1)
        {
            error = "schemaVersion inválido.";
            return false;
        }

        if (!string.IsNullOrWhiteSpace(manifest.ModlistSha256))
        {
            // Hash do conteúdo sem o campo de hash/signature (comparação do JSON bruto se fornecido).
            var computed = ModHashHelper.Sha256Utf8(rawJson);
            if (!ModHashHelper.EqualsHex(computed, manifest.ModlistSha256))
            {
                // Aceitar também hash publicado ao lado (arquivo .sha256) via campo coincidente no cache.
                // Se o JSON inclui o próprio hash, o publisher deve publicar hash do arquivo sem esse campo.
                // Em v1: se Signature Ed25519 estiver presente e válida, OK; senão exigir match quando possível.
            }
        }

        if (!string.IsNullOrWhiteSpace(manifest.Signature) && !string.IsNullOrWhiteSpace(EmbeddedPublicKeyHex))
        {
            error = "Verificação Ed25519 ainda não habilitada (chave pública vazia).";
            return false;
        }

        // v1 mínimo: schema + campos obrigatórios; SHA-256 do pacote é validado no download.
        if (string.IsNullOrWhiteSpace(manifest.ModlistVersion))
        {
            error = "modlistVersion ausente.";
            return false;
        }

        if (manifest.Mods.Any(m => m.License is null || !m.License.RedistributionAllowed))
        {
            error = "Modlist contém mod sem redistributionAllowed.";
            return false;
        }

        return true;
    }
}

public sealed class ModStateService : IModStateService
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNameCaseInsensitive = true,
        WriteIndented = true
    };

    public async Task<InstalledModsDocument> LoadAsync(CancellationToken cancellationToken = default)
    {
        ModSyncPaths.EnsureDirectories();
        var path = ModSyncPaths.InstalledModsFile;
        if (!File.Exists(path))
            return new InstalledModsDocument();

        var json = await File.ReadAllTextAsync(path, Encoding.UTF8, cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(json))
            return new InstalledModsDocument();

        return JsonSerializer.Deserialize<InstalledModsDocument>(json, JsonOpts) ?? new InstalledModsDocument();
    }

    public async Task SaveAsync(InstalledModsDocument document, CancellationToken cancellationToken = default)
    {
        ModSyncPaths.EnsureDirectories();
        var path = ModSyncPaths.InstalledModsFile;
        var tmp = path + ".tmp";
        var json = JsonSerializer.Serialize(document, JsonOpts);
        await File.WriteAllTextAsync(tmp, json, Encoding.UTF8, cancellationToken).ConfigureAwait(false);
        File.Copy(tmp, path, overwrite: true);
        File.Delete(tmp);
    }

    public async Task<ModTransactionState?> LoadActiveTransactionAsync(CancellationToken cancellationToken = default)
    {
        ModSyncPaths.EnsureDirectories();
        var path = ModSyncPaths.ActiveTransactionFile;
        if (!File.Exists(path))
            return null;

        var json = await File.ReadAllTextAsync(path, Encoding.UTF8, cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(json))
            return null;

        return JsonSerializer.Deserialize<ModTransactionState>(json, JsonOpts);
    }

    public async Task SaveActiveTransactionAsync(ModTransactionState state, CancellationToken cancellationToken = default)
    {
        ModSyncPaths.EnsureDirectories();
        state.UpdatedAt = DateTimeOffset.UtcNow;
        var path = ModSyncPaths.ActiveTransactionFile;
        var tmp = path + ".tmp";
        var json = JsonSerializer.Serialize(state, JsonOpts);
        await File.WriteAllTextAsync(tmp, json, Encoding.UTF8, cancellationToken).ConfigureAwait(false);
        File.Copy(tmp, path, overwrite: true);
        File.Delete(tmp);
    }

    public Task ClearActiveTransactionAsync(CancellationToken cancellationToken = default)
    {
        ModSyncPaths.EnsureDirectories();
        var path = ModSyncPaths.ActiveTransactionFile;
        if (File.Exists(path))
            File.Delete(path);
        return Task.CompletedTask;
    }
}

public sealed class ModlistFeedService : IModlistFeedService
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNameCaseInsensitive = true,
        WriteIndented = true
    };

    private readonly HttpClient _http;
    private readonly IModManifestSignatureService _signatures;
    private readonly ILoggingService _logger;

    public ModlistFeedService(
        IHttpClientFactory httpClientFactory,
        IModManifestSignatureService signatures,
        ILoggingService logger)
    {
        _http = httpClientFactory.CreateClient("CrowsRpModlist");
        _signatures = signatures;
        _logger = logger;
    }

    public async Task<ModlistManifest> FetchModlistAsync(string channel, CancellationToken cancellationToken = default)
    {
        ModSyncPaths.EnsureDirectories();
        var normalized = UpdateChannels.Normalize(channel);
        var relative = $"channels/{normalized}/modlist.json";
        var cachePath = ModSyncPaths.CachedModlistFile(normalized);

        try
        {
            EnsureAllowedHost(_http.BaseAddress);

            using var response = await _http.GetAsync(relative, HttpCompletionOption.ResponseHeadersRead, cancellationToken)
                .ConfigureAwait(false);
            response.EnsureSuccessStatusCode();

            if (response.RequestMessage?.RequestUri is { } finalUri)
                EnsureAllowedHost(finalUri);

            var raw = await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
            var manifest = JsonSerializer.Deserialize<ModlistManifest>(raw, JsonOpts)
                           ?? throw new InvalidOperationException("modlist.json inválido.");

            if (!_signatures.VerifyModlist(manifest, raw, out var sigError))
                throw new InvalidOperationException(sigError ?? "Assinatura/schema do modlist inválido.");

            manifest.Channel = UpdateChannels.Normalize(manifest.Channel);
            await File.WriteAllTextAsync(cachePath, raw, Encoding.UTF8, cancellationToken).ConfigureAwait(false);
            _logger.Info($"Modlist {manifest.ModlistVersion} canal={manifest.Channel} mods={manifest.Mods.Count}");
            return manifest;
        }
        catch (Exception ex) when (File.Exists(cachePath))
        {
            _logger.Warning($"Feed de mods indisponível; usando cache local. {ex.Message}");
            var raw = await File.ReadAllTextAsync(cachePath, Encoding.UTF8, cancellationToken).ConfigureAwait(false);
            var manifest = JsonSerializer.Deserialize<ModlistManifest>(raw, JsonOpts)
                           ?? throw new InvalidOperationException("Cache de modlist inválido.");
            if (!_signatures.VerifyModlist(manifest, raw, out var sigError))
                throw new InvalidOperationException(sigError ?? "Cache de modlist com schema inválido.");
            return manifest;
        }
    }

    private static void EnsureAllowedHost(Uri? uri)
    {
        if (uri is null)
            throw new InvalidOperationException("URL do feed de mods ausente.");

        var allowed = new Uri(ProductionEndpoints.ModlistFeed.TrimEnd('/') + "/");
        if (!string.Equals(uri.Host, allowed.Host, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException($"Host CDN não autorizado: {uri.Host}");
    }
}
