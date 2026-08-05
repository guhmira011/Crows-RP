using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text.Json;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class GameTicketService : IGameTicketService
{
    private readonly HttpClient _http;
    private readonly IAuthenticationService _auth;
    private readonly IConfigurationService _configuration;
    private readonly ILoggingService _logger;

    public GameTicketService(
        IHttpClientFactory httpClientFactory,
        IAuthenticationService auth,
        IConfigurationService configuration,
        ILoggingService logger)
    {
        _http = httpClientFactory.CreateClient("SkyrimRpApi");
        _auth = auth;
        _configuration = configuration;
        _logger = logger;
    }

    public async Task<GameConnectionTicket> IssueAsync(CancellationToken ct = default)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/game/tickets");
        if (!string.IsNullOrEmpty(_auth.AccessToken))
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _auth.AccessToken);

        using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
        res.EnsureSuccessStatusCode();
        await using var stream = await res.Content.ReadAsStreamAsync(ct).ConfigureAwait(false);
        using var doc = await JsonDocument.ParseAsync(stream, cancellationToken: ct).ConfigureAwait(false);
        var root = doc.RootElement;
        var server = root.GetProperty("server");
        return new GameConnectionTicket
        {
            Ticket = root.GetProperty("ticket").GetString() ?? string.Empty,
            ExpiresAt = root.GetProperty("expiresAt").GetDateTimeOffset(),
            ServerAddress = server.GetProperty("address").GetString() ?? "127.0.0.1",
            ServerPort = server.GetProperty("port").GetInt32()
        };
    }

    public void WriteProvisionalTicketFiles(GameConnectionTicket ticket, string skyrimPath)
    {
        var sessionDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "SkyrimRP",
            "Session");
        Directory.CreateDirectory(sessionDir);
        var sessionFile = Path.Combine(sessionDir, "game-ticket.json");
        var json = JsonSerializer.Serialize(new
        {
            ticket = ticket.Ticket,
            expiresAt = ticket.ExpiresAt,
            server = new { address = ticket.ServerAddress, port = ticket.ServerPort }
        });
        File.WriteAllText(sessionFile, json);

        // Canal provisório lido pelo cliente stock (auth-data-no-load.js)
        var pluginsNoLoad = Path.Combine(skyrimPath, "Data", "Platform", "PluginsNoLoad");
        Directory.CreateDirectory(pluginsNoLoad);
        var authData = Path.Combine(pluginsNoLoad, "auth-data-no-load.js");
        var displayName = _auth.Account?.Username;
        var remote = JsonSerializer.Serialize(new
        {
            session = ticket.Ticket,
            masterApiId = 0,
            discordUsername = string.IsNullOrWhiteSpace(displayName) ? "SkyrimRP" : displayName,
            discordDiscriminator = (string?)null,
            discordAvatar = (string?)null
        });
        File.WriteAllText(authData, "//" + remote);

        DeployAuthBootstrap(skyrimPath);
        PatchClientSettings(ticket, skyrimPath);

        _logger.Info("GameTicket provisório gravado (hash não logado).");
    }

    public void ClearProvisionalTicketFiles(string? skyrimPath)
    {
        var sessionFile = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "SkyrimRP",
            "Session",
            "game-ticket.json");
        if (File.Exists(sessionFile))
            File.Delete(sessionFile);

        if (!string.IsNullOrWhiteSpace(skyrimPath))
        {
            var authData = Path.Combine(skyrimPath, "Data", "Platform", "PluginsNoLoad", "auth-data-no-load.js");
            if (File.Exists(authData))
                File.WriteAllText(authData, "//null");
        }
    }

    private void PatchClientSettings(GameConnectionTicket ticket, string skyrimPath)
    {
        var settingsPath = Path.Combine(skyrimPath, "Data", "Platform", "Plugins", "skymp5-client-settings.txt");
        if (!File.Exists(settingsPath))
        {
            _logger.Warning("skymp5-client-settings.txt não encontrado; não foi possível apontar master local.");
            return;
        }

        var master = ProductionEndpoints.ApiBaseUrl;
        var masterKey = ProductionEndpoints.GameServerId;
        var serverIp = ProductionEndpoints.ServerAddress;
        var serverPort = ProductionEndpoints.ServerPort;

        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(settingsPath));
            using var stream = new MemoryStream();
            using (var writer = new Utf8JsonWriter(stream, new JsonWriterOptions { Indented = true }))
            {
                var written = new HashSet<string>(StringComparer.Ordinal);

                writer.WriteStartObject();
                foreach (var prop in doc.RootElement.EnumerateObject())
                {
                    if (prop.NameEquals("gameData"))
                    {
                        writer.WritePropertyName("gameData");
                        writer.WriteStartObject();
                        writer.WriteEndObject();
                        written.Add("gameData");
                        continue;
                    }

                    if (prop.NameEquals("server-ip"))
                    {
                        writer.WriteString("server-ip", serverIp);
                        written.Add("server-ip");
                        continue;
                    }

                    if (prop.NameEquals("server-port"))
                    {
                        writer.WriteNumber("server-port", serverPort);
                        written.Add("server-port");
                        continue;
                    }

                    if (prop.NameEquals("master"))
                    {
                        writer.WriteString("master", master);
                        written.Add("master");
                        continue;
                    }

                    if (prop.NameEquals("server-master-key") || prop.NameEquals("master-key"))
                    {
                        writer.WriteString(prop.Name, masterKey);
                        written.Add(prop.Name);
                        continue;
                    }

                    if (prop.NameEquals("server-info-ignore"))
                    {
                        writer.WriteBoolean("server-info-ignore", true);
                        written.Add("server-info-ignore");
                        continue;
                    }

                    prop.WriteTo(writer);
                    written.Add(prop.Name);
                }

                if (!written.Contains("gameData"))
                {
                    writer.WritePropertyName("gameData");
                    writer.WriteStartObject();
                    writer.WriteEndObject();
                }

                if (!written.Contains("server-ip"))
                    writer.WriteString("server-ip", serverIp);
                if (!written.Contains("server-port"))
                    writer.WriteNumber("server-port", serverPort);
                if (!written.Contains("master"))
                    writer.WriteString("master", master);
                if (!written.Contains("server-master-key"))
                    writer.WriteString("server-master-key", masterKey);
                if (!written.Contains("server-info-ignore"))
                    writer.WriteBoolean("server-info-ignore", true);

                writer.WriteEndObject();
            }

            File.WriteAllBytes(settingsPath, stream.ToArray());
            _logger.Info("Cliente apontado para o servidor de produção.");
        }
        catch (Exception ex)
        {
            _logger.Warning($"Não foi possível atualizar settings do cliente: {ex.Message}");
        }
    }

    private void DeployAuthBootstrap(string skyrimPath)
    {
        try
        {
            var plugins = Path.Combine(skyrimPath, "Data", "Platform", "Plugins");
            Directory.CreateDirectory(plugins);
            var dest = Path.Combine(plugins, "skyrp-auth-bootstrap.js");

            var source = ResolveBootstrapSource();
            if (source is null)
            {
                _logger.Warning("skyrp-auth-bootstrap.js não encontrado junto ao launcher; auto-login pode não funcionar.");
                return;
            }

            File.Copy(source, dest, overwrite: true);
            _logger.Info("Helper skyrp-auth-bootstrap.js implantado no cliente.");
        }
        catch (Exception ex)
        {
            _logger.Warning($"Falha ao implantar skyrp-auth-bootstrap.js: {ex.Message}");
        }
    }

    private static string? ResolveBootstrapSource()
    {
        var candidates = new[]
        {
            Path.Combine(AppContext.BaseDirectory, "Assets", "skyrp-auth-bootstrap.js"),
            Path.Combine(AppContext.BaseDirectory, "skyrp-auth-bootstrap.js"),
            // Dev: repo layout
            Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "integration", "skymp-auth", "client-plugin", "skyrp-auth-bootstrap.js")),
        };

        foreach (var path in candidates)
        {
            if (File.Exists(path))
                return path;
        }

        return null;
    }
}
