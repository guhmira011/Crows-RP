using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class DynamicClientConfigurationService : IDynamicClientConfigurationService
{
    public const string DynamicConfigReplacedReason = "DYNAMIC_CONFIG_REPLACED";

    private static readonly HashSet<string> AllowedRootKeys = new(StringComparer.Ordinal)
    {
        "gameData",
        "master",
        "server-ip",
        "server-port",
        "server-master-key",
        "master-key",
        "server-info-ignore"
    };

    private static readonly JsonSerializerOptions PrettyJson = new()
    {
        WriteIndented = true
    };

    private readonly ILoggingService _logger;

    public DynamicClientConfigurationService(ILoggingService logger)
    {
        _logger = logger;
    }

    public Task<DynamicConfigWriteResult> WriteSkyMpClientSettingsAsync(
        string skyrimPath,
        GameConnectionTicket ticket,
        CancellationToken cancellationToken = default)
    {
        return Task.Run(
            () => WriteCore(skyrimPath, ticket, cancellationToken),
            cancellationToken);
    }

    public Task<DynamicConfigValidationResult> ValidateSkyMpClientSettingsAsync(
        string filePath,
        GameConnectionTicket ticket,
        CancellationToken cancellationToken = default)
    {
        return Task.Run(
            () => ValidateCore(filePath, ticket, cancellationToken),
            cancellationToken);
    }

    private DynamicConfigWriteResult WriteCore(
        string skyrimPath,
        GameConnectionTicket ticket,
        CancellationToken ct)
    {
        ClientProfilePaths.EnsureDirectories();
        RecoverIncompleteMarkerIfNeeded();

        if (string.IsNullOrWhiteSpace(ticket.Ticket))
            return FailWrite("Ticket de jogo inválido.", new[] { "ticket vazio" });

        if (string.IsNullOrWhiteSpace(skyrimPath) || !Directory.Exists(skyrimPath))
            return FailWrite("Pasta do Skyrim inválida.", new[] { "skyrimPath" });

        string skyrimFull;
        try
        {
            skyrimFull = Path.GetFullPath(skyrimPath.Trim());
        }
        catch (Exception ex)
        {
            return FailWrite("Pasta do Skyrim inválida.", new[] { ex.Message });
        }

        var relative = ClientManagedPaths.SkyMpClientSettingsRelative.Replace('/', Path.DirectorySeparatorChar);
        if (!IsSafeRelative(relative))
            return FailWrite("Caminho dinâmico inseguro.", new[] { relative });

        var finalPath = Path.Combine(skyrimFull, relative);
        if (!IsUnderRoot(finalPath, skyrimFull))
            return FailWrite("Path traversal bloqueado.", new[] { relative });

        var pluginsDir = Path.GetDirectoryName(finalPath)!;
        Directory.CreateDirectory(pluginsDir);

        string? quarantinePath = null;
        try
        {
            if (File.Exists(finalPath))
            {
                var fi = new FileInfo(finalPath);
                var oldHash = ComputeSha256(finalPath);
                _logger.Info(
                    $"Settings antigo encontrado: size={fi.Length} sha256={oldHash} path={relative}");

                WritePendingMarker(skyrimFull, finalPath);
                quarantinePath = QuarantineExisting(finalPath, relative, fi, oldHash, ct);
                _logger.Info($"Quarentena criada: {quarantinePath}");
            }
            else
            {
                _logger.Info("Settings dinâmico ausente — será criado do zero.");
                WritePendingMarker(skyrimFull, finalPath);
            }

            ct.ThrowIfCancellationRequested();

            // Sempre host público — não usar address da API/ticket se vier loopback.
            var address = ProductionEndpoints.ServerAddress;
            var port = ProductionEndpoints.ServerPort;
            var effectiveTicket = new GameConnectionTicket
            {
                Ticket = ticket.Ticket,
                ExpiresAt = ticket.ExpiresAt,
                ServerAddress = address,
                ServerPort = port
            };

            var content = BuildSettingsBytes(address, port);
            var tmpPath = finalPath + ".tmp";

            try
            {
                AtomicWrite(tmpPath, finalPath, content, effectiveTicket, ct);
            }
            catch (UnauthorizedAccessException ex)
            {
                _logger.Error("Sem permissão para escrever skymp5-client-settings.txt.", ex);
                return FailWrite(
                    "Não foi possível criar a configuração do cliente.",
                    new[] { "permission denied: " + ex.Message },
                    quarantinePath);
            }
            catch (IOException ex)
            {
                _logger.Error("Arquivo em uso ou I/O ao escrever skymp5-client-settings.txt.", ex);
                return FailWrite(
                    "Não foi possível criar a configuração do cliente.",
                    new[] { "io: " + ex.Message },
                    quarantinePath);
            }

            var validation = ValidateCore(finalPath, effectiveTicket, ct);
            if (!validation.Success)
            {
                TryDelete(finalPath);
                return FailWrite(
                    "Não foi possível criar a configuração do cliente.",
                    validation.Errors,
                    quarantinePath);
            }

            ClearPendingMarker();
            _logger.Info(
                $"Settings dinâmico gerado: address={address} port={port} path={finalPath}");
            _logger.Info("Validação final do settings: aprovada");

            return new DynamicConfigWriteResult
            {
                Success = true,
                Message = "Configuração do cliente atualizada.",
                FinalPath = finalPath,
                QuarantinePath = quarantinePath,
                AppliedServerAddress = address,
                AppliedServerPort = port
            };
        }
        catch (OperationCanceledException)
        {
            return FailWrite("Configuração do cliente cancelada.", Array.Empty<string>(), quarantinePath);
        }
        catch (Exception ex)
        {
            _logger.Error("Falha ao gerar skymp5-client-settings.txt.", ex);
            return FailWrite(
                "Não foi possível criar a configuração do cliente.",
                new[] { ex.Message },
                quarantinePath);
        }
    }

    private void AtomicWrite(
        string tmpPath,
        string finalPath,
        byte[] content,
        GameConnectionTicket ticket,
        CancellationToken ct)
    {
        TryDelete(tmpPath);

        using (var fs = new FileStream(
                   tmpPath,
                   FileMode.CreateNew,
                   FileAccess.Write,
                   FileShare.None,
                   bufferSize: 4096,
                   FileOptions.WriteThrough))
        {
            fs.Write(content, 0, content.Length);
            fs.Flush(flushToDisk: true);
        }

        ct.ThrowIfCancellationRequested();

        var tmpValidation = ValidateCore(tmpPath, ticket, ct);
        if (!tmpValidation.Success)
        {
            TryDelete(tmpPath);
            throw new InvalidDataException(
                "Temporário inválido: " + string.Join("; ", tmpValidation.Errors));
        }

        // Substituição atômica no mesmo volume (Windows).
        if (File.Exists(finalPath))
            File.Replace(tmpPath, finalPath, destinationBackupFileName: null, ignoreMetadataErrors: true);
        else
            File.Move(tmpPath, finalPath);

        TryDelete(tmpPath);
    }

    private string QuarantineExisting(
        string finalPath,
        string relative,
        FileInfo fi,
        string oldHash,
        CancellationToken ct)
    {
        var quarantineDir = ClientProfilePaths.NewQuarantineDirectory();
        var target = Path.Combine(quarantineDir, relative);
        Directory.CreateDirectory(Path.GetDirectoryName(target)!);

        File.Move(finalPath, target);
        try
        {
            File.SetLastWriteTimeUtc(target, fi.LastWriteTimeUtc);
        }
        catch
        {
            // best-effort
        }

        ct.ThrowIfCancellationRequested();

        var qHash = ComputeSha256(target);
        var manifest = new
        {
            createdAtUtc = DateTime.UtcNow.ToString("o"),
            reason = DynamicConfigReplacedReason,
            files = new[]
            {
                new
                {
                    relativePath = ClientManagedPaths.SkyMpClientSettingsRelative,
                    originalPath = finalPath,
                    originalSize = fi.Length,
                    originalSha256 = oldHash,
                    quarantineSha256 = qHash,
                    lastWriteTimeUtc = fi.LastWriteTimeUtc.ToString("o"),
                    reason = DynamicConfigReplacedReason
                }
            }
        };

        File.WriteAllText(
            Path.Combine(quarantineDir, "quarantine-manifest.json"),
            JsonSerializer.Serialize(manifest, PrettyJson),
            new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));

        return target;
    }

    private DynamicConfigValidationResult ValidateCore(
        string filePath,
        GameConnectionTicket ticket,
        CancellationToken ct)
    {
        var endpointErrors = ValidateTicketEndpoint(ticket);
        if (endpointErrors.Count > 0)
        {
            return new DynamicConfigValidationResult
            {
                Success = false,
                Message = "Ticket com endpoint inválido.",
                Errors = endpointErrors
            };
        }

        if (string.IsNullOrWhiteSpace(filePath))
            return FailValidation("Caminho do settings vazio.");

        string full;
        try
        {
            full = Path.GetFullPath(filePath);
        }
        catch (Exception ex)
        {
            return FailValidation("Caminho inválido.", ex.Message);
        }

        if (full.Contains(".." + Path.DirectorySeparatorChar, StringComparison.Ordinal) ||
            full.Contains(".." + Path.AltDirectorySeparatorChar, StringComparison.Ordinal))
        {
            // Path.GetFullPath já resolve ..; bloqueio adicional de relative inseguro na API pública
        }

        if (!File.Exists(full))
            return FailValidation("Arquivo de configuração ausente.", full);

        ct.ThrowIfCancellationRequested();

        byte[] bytes;
        try
        {
            bytes = File.ReadAllBytes(full);
        }
        catch (UnauthorizedAccessException ex)
        {
            return FailValidation("Sem permissão para ler a configuração.", ex.Message);
        }
        catch (IOException ex)
        {
            return FailValidation("Arquivo de configuração em uso.", ex.Message);
        }

        if (bytes.Length >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF)
            return FailValidation("Encoding inválido: BOM UTF-8 não permitido.");

        string text;
        try
        {
            text = Encoding.UTF8.GetString(bytes);
        }
        catch (Exception ex)
        {
            return FailValidation("Encoding inválido.", ex.Message);
        }

        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(text);
        }
        catch (Exception ex)
        {
            return FailValidation("Formato inválido (JSON).", ex.Message);
        }

        using (doc)
        {
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
                return FailValidation("Formato inválido: raiz deve ser objeto JSON.");

            var errors = new List<string>();
            var expectedIp = ProductionEndpoints.ServerAddress;
            var expectedPort = ProductionEndpoints.ServerPort;
            var expectedMaster = ProductionEndpoints.ApiBaseUrl.TrimEnd('/');
            var expectedKey = ProductionEndpoints.GameServerId;

            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (var prop in doc.RootElement.EnumerateObject())
            {
                seen.Add(prop.Name);
                if (!AllowedRootKeys.Contains(prop.Name))
                    errors.Add($"chave proibida/desconhecida: {prop.Name}");
            }

            Require(seen, "gameData", errors);
            Require(seen, "master", errors);
            Require(seen, "server-ip", errors);
            Require(seen, "server-port", errors);
            Require(seen, "server-master-key", errors);
            Require(seen, "server-info-ignore", errors);

            if (doc.RootElement.TryGetProperty("gameData", out var gameData))
            {
                if (gameData.ValueKind != JsonValueKind.Object)
                {
                    errors.Add("gameData deve ser objeto");
                }
                else
                {
                    foreach (var inner in gameData.EnumerateObject())
                    {
                        if (inner.NameEquals("profileId") || inner.NameEquals("session"))
                            errors.Add($"gameData.{inner.Name} não permitido (fluxo GameTicket)");
                        else
                            errors.Add($"gameData.{inner.Name} residual não permitido");
                    }
                }
            }

            if (doc.RootElement.TryGetProperty("server-ip", out var ipEl))
            {
                var ip = ipEl.GetString()?.Trim() ?? string.Empty;
                if (!string.Equals(ip, expectedIp, StringComparison.OrdinalIgnoreCase))
                    errors.Add($"server-ip '{ip}' != '{expectedIp}'");
            }

            if (doc.RootElement.TryGetProperty("server-port", out var portEl))
            {
                if (portEl.ValueKind != JsonValueKind.Number || !portEl.TryGetInt32(out var port) ||
                    port != expectedPort)
                {
                    errors.Add($"server-port diferente do ticket ({expectedPort})");
                }
            }

            if (doc.RootElement.TryGetProperty("master", out var masterEl))
            {
                var master = (masterEl.GetString() ?? string.Empty).Trim().TrimEnd('/');
                if (!string.Equals(master, expectedMaster, StringComparison.OrdinalIgnoreCase))
                    errors.Add("master diferente do Crows RP");
            }

            if (doc.RootElement.TryGetProperty("server-master-key", out var keyEl))
            {
                var key = keyEl.GetString() ?? string.Empty;
                if (!string.Equals(key, expectedKey, StringComparison.Ordinal))
                    errors.Add("server-master-key diferente do Crows RP");
            }

            if (doc.RootElement.TryGetProperty("master-key", out var legacyKey) &&
                !string.Equals(legacyKey.GetString() ?? string.Empty, expectedKey, StringComparison.Ordinal))
            {
                errors.Add("master-key legado inválido");
            }

            if (doc.RootElement.TryGetProperty("server-info-ignore", out var ignoreEl) &&
                (ignoreEl.ValueKind != JsonValueKind.True))
            {
                errors.Add("server-info-ignore deve ser true");
            }

            // Residual explícito de outro servidor / sessão
            foreach (var banned in new[] { "profileId", "session", "endpoint", "server" })
            {
                if (doc.RootElement.TryGetProperty(banned, out _))
                    errors.Add($"chave residual proibida: {banned}");
            }

            if (errors.Count > 0)
            {
                _logger.Warning("Validação final do settings: falhou — " + string.Join("; ", errors.Take(8)));
                return new DynamicConfigValidationResult
                {
                    Success = false,
                    Message = "Configuração do cliente inválida.",
                    Errors = errors
                };
            }
        }

        return new DynamicConfigValidationResult
        {
            Success = true,
            Message = "Configuração do cliente válida."
        };
    }

    public static byte[] BuildSettingsBytes(string serverAddress, int serverPort)
    {
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream, new JsonWriterOptions { Indented = true }))
        {
            writer.WriteStartObject();

            writer.WritePropertyName("gameData");
            writer.WriteStartObject();
            writer.WriteEndObject();

            writer.WriteString("master", ProductionEndpoints.ApiBaseUrl);
            writer.WriteString("server-ip", serverAddress);
            writer.WriteString("server-master-key", ProductionEndpoints.GameServerId);
            writer.WriteBoolean("server-info-ignore", true);
            writer.WriteNumber("server-port", serverPort);

            writer.WriteEndObject();
        }

        return stream.ToArray();
    }

    private static List<string> ValidateTicketEndpoint(GameConnectionTicket ticket)
    {
        var errors = new List<string>();
        if (!NetworkValidation.IsValidHost(ticket.ServerAddress))
            errors.Add("server address inválido");
        if (!NetworkValidation.IsValidPort(ticket.ServerPort))
            errors.Add("server port inválida");
        return errors;
    }

    private void RecoverIncompleteMarkerIfNeeded()
    {
        var marker = PendingMarkerPath();
        if (!File.Exists(marker))
            return;

        _logger.Warning(
            "Estado incompleto detectado (quarentena/settings). " +
            "Não restaurando arquivo antigo; regenerando configuração Crows RP.");
    }

    private void WritePendingMarker(string skyrimFull, string settingsPath)
    {
        var payload = new
        {
            status = "pending",
            reason = DynamicConfigReplacedReason,
            startedAtUtc = DateTime.UtcNow.ToString("o"),
            skyrimPath = skyrimFull,
            settingsPath
        };
        File.WriteAllText(
            PendingMarkerPath(),
            JsonSerializer.Serialize(payload, PrettyJson),
            new UTF8Encoding(false));
    }

    private static void ClearPendingMarker()
    {
        TryDelete(PendingMarkerPath());
    }

    private static string PendingMarkerPath() =>
        Path.Combine(ClientProfilePaths.ProfileRoot, "dynamic-settings-pending.json");

    private static void Require(HashSet<string> seen, string key, List<string> errors)
    {
        if (!seen.Contains(key))
            errors.Add($"chave obrigatória ausente: {key}");
    }

    private static DynamicConfigWriteResult FailWrite(
        string message,
        IReadOnlyList<string> errors,
        string? quarantinePath = null) =>
        new()
        {
            Success = false,
            Message = message,
            QuarantinePath = quarantinePath,
            Errors = errors
        };

    private static DynamicConfigValidationResult FailValidation(string message, params string[] errors) =>
        new()
        {
            Success = false,
            Message = message,
            Errors = errors.Length == 0 ? new[] { message } : errors
        };

    private static bool IsSafeRelative(string rel)
    {
        if (string.IsNullOrWhiteSpace(rel)) return false;
        if (Path.IsPathRooted(rel)) return false;
        if (rel.Contains("..", StringComparison.Ordinal)) return false;
        if (rel.Length >= 2 && char.IsLetter(rel[0]) && rel[1] == ':') return false;
        return true;
    }

    private static bool IsUnderRoot(string path, string root)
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

    private static string ComputeSha256(string path)
    {
        using var stream = File.OpenRead(path);
        return Convert.ToHexString(SHA256.HashData(stream));
    }

    private static void TryDelete(string path)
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
}
