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
    private readonly ILoggingService _logger;

    public GameTicketService(
        IHttpClientFactory httpClientFactory,
        IAuthenticationService auth,
        ILoggingService logger)
    {
        _http = httpClientFactory.CreateClient("SkyrimRpApi");
        _auth = auth;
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

        // Endpoint do jogo é sempre o host público — ignora address da API (ex.: 127.0.0.1 no Docker).
        var apiAddress = "n/a";
        try
        {
            if (root.TryGetProperty("server", out var server) &&
                server.TryGetProperty("address", out var addrEl))
                apiAddress = addrEl.GetString() ?? "n/a";
        }
        catch
        {
            // ignore
        }

        if (!string.Equals(apiAddress, ProductionEndpoints.ServerAddress, StringComparison.OrdinalIgnoreCase))
        {
            _logger.Info(
                $"GameTicket: address da API ({apiAddress}) ignorado; " +
                $"cliente usa {ProductionEndpoints.ServerAddress}:{ProductionEndpoints.ServerPort}");
        }

        return new GameConnectionTicket
        {
            Ticket = root.GetProperty("ticket").GetString() ?? string.Empty,
            ExpiresAt = root.GetProperty("expiresAt").GetDateTimeOffset(),
            ServerAddress = ProductionEndpoints.ServerAddress,
            ServerPort = ProductionEndpoints.ServerPort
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
        // skymp5-client-settings.txt é regenerado por IDynamicClientConfigurationService (não patch).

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
