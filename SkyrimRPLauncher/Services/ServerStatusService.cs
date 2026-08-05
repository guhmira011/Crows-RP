using System.Diagnostics;
using System.Net.Http;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text.Json.Serialization;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class ServerStatusService : IServerStatusService
{
    private static readonly TimeSpan DefaultTimeout = TimeSpan.FromSeconds(2.5);

    private readonly ILoggingService _logger;
    private readonly HttpClient _http;

    public ServerStatusService(ILoggingService logger, IHttpClientFactory httpClientFactory)
    {
        _logger = logger;
        _http = httpClientFactory.CreateClient("SkyrimRpApi");
    }

    public async Task<ServerStatus> GetServerStatusAsync(
        string host,
        int port,
        CancellationToken cancellationToken = default)
    {
        var checkedAt = DateTime.UtcNow;
        _logger.Info($"Teste de servidor iniciado ({host}:{port})");

        if (!NetworkValidation.IsValidHost(host))
        {
            _logger.Info("Servidor offline");
            return Offline(host, port, checkedAt, "Endereço do servidor inválido.");
        }

        if (!NetworkValidation.IsValidPort(port))
        {
            _logger.Info("Servidor offline");
            return Offline(host, port, checkedAt, "Porta do servidor inválida.");
        }

        using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        linkedCts.CancelAfter(DefaultTimeout);

        var sw = Stopwatch.StartNew();
        var tcpOnline = false;
        int? ping = null;
        string? error = null;

        try
        {
            // Porta de jogo SkyMP é UDP; a UI HTTP escuta em TCP (7777→3000, senão port+1).
            var uiPort = port == 7777 ? 3000 : port + 1;
            using var client = new TcpClient();
            await client.ConnectAsync(host.Trim(), uiPort, linkedCts.Token).ConfigureAwait(false);
            sw.Stop();
            client.Close();

            tcpOnline = true;
            ping = (int)Math.Max(0, sw.ElapsedMilliseconds);
            _logger.Info($"Servidor online (TCP UI {uiPort}, ~{ping} ms).");
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            error = "Tempo esgotado ao conectar.";
        }
        catch (OperationCanceledException)
        {
            error = "Verificação cancelada.";
        }
        catch (SocketException ex)
        {
            _logger.Error($"Servidor offline (socket {ex.SocketErrorCode}).", ex);
            error = ex.SocketErrorCode switch
            {
                SocketError.ConnectionRefused => "Conexão recusada.",
                SocketError.HostNotFound => "Host não encontrado (DNS).",
                SocketError.TimedOut => "Tempo esgotado ao conectar.",
                _ => "Falha de conexão."
            };
        }
        catch (Exception ex)
        {
            _logger.Error("Servidor offline.", ex);
            error = "Não foi possível verificar o servidor.";
        }

        int? players = null;
        int? maxPlayers = null;
        var apiOnline = false;
        try
        {
            using var apiCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            apiCts.CancelAfter(TimeSpan.FromSeconds(3));
            var dto = await _http.GetFromJsonAsync<ApiServerStatusDto>("api/v1/server/status", apiCts.Token)
                .ConfigureAwait(false);
            if (dto is not null)
            {
                apiOnline = dto.Online;
                players = dto.Players;
                maxPlayers = dto.MaxPlayers;
                _logger.Info($"Status API: online={apiOnline}, players={players}/{maxPlayers}");
            }
        }
        catch (Exception ex)
        {
            _logger.Info($"Player count indisponível via API: {ex.Message}");
        }

        var isOnline = tcpOnline || apiOnline;
        if (!isOnline)
        {
            _logger.Info("Servidor offline");
            return Offline(host, port, checkedAt, error ?? "Servidor offline.");
        }

        return new ServerStatus
        {
            IsOnline = true,
            Host = host.Trim(),
            Port = port,
            Ping = ping,
            CheckedAt = checkedAt,
            ErrorMessage = tcpOnline ? null : error,
            PlayerCount = players,
            MaxPlayers = maxPlayers
        };
    }

    private static ServerStatus Offline(string host, int port, DateTime checkedAt, string err) => new()
    {
        IsOnline = false,
        Host = host?.Trim() ?? string.Empty,
        Port = port,
        Ping = null,
        CheckedAt = checkedAt,
        ErrorMessage = err
    };

    private sealed class ApiServerStatusDto
    {
        [JsonPropertyName("online")]
        public bool Online { get; set; }

        [JsonPropertyName("players")]
        public int? Players { get; set; }

        [JsonPropertyName("maxPlayers")]
        public int? MaxPlayers { get; set; }
    }
}
