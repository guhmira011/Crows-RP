using System.Diagnostics;
using System.Net.Sockets;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Models;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class ServerStatusService : IServerStatusService
{
    private static readonly TimeSpan DefaultTimeout = TimeSpan.FromSeconds(2.5);

    private readonly ILoggingService _logger;

    public ServerStatusService(ILoggingService logger)
    {
        _logger = logger;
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

        try
        {
            // Porta de jogo SkyMP é UDP; a UI HTTP escuta em TCP (7777→3000, senão port+1).
            var uiPort = port == 7777 ? 3000 : port + 1;
            using var client = new TcpClient();
            await client.ConnectAsync(host.Trim(), uiPort, linkedCts.Token).ConfigureAwait(false);
            sw.Stop();

            // Conexão TCP na UI = servidor provavelmente ativo.
            // Não valida o protocolo SkyMP (UDP da porta de jogo).
            client.Close();

            var ping = (int)Math.Max(0, sw.ElapsedMilliseconds);
            _logger.Info($"Servidor online (TCP UI {uiPort}, ~{ping} ms). Protocolo multiplayer não verificado.");

            return new ServerStatus
            {
                IsOnline = true,
                Host = host.Trim(),
                Port = port,
                Ping = ping,
                CheckedAt = checkedAt,
                ErrorMessage = null
            };
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            _logger.Info("Servidor offline");
            return Offline(host, port, checkedAt, "Tempo esgotado ao conectar.");
        }
        catch (OperationCanceledException)
        {
            _logger.Info("Servidor offline");
            return Offline(host, port, checkedAt, "Verificação cancelada.");
        }
        catch (SocketException ex)
        {
            _logger.Error($"Servidor offline (socket {ex.SocketErrorCode}).", ex);
            var friendly = ex.SocketErrorCode switch
            {
                SocketError.ConnectionRefused => "Conexão recusada.",
                SocketError.HostNotFound => "Host não encontrado (DNS).",
                SocketError.TimedOut => "Tempo esgotado ao conectar.",
                _ => "Falha de conexão."
            };
            return Offline(host, port, checkedAt, friendly);
        }
        catch (ArgumentException ex)
        {
            _logger.Error("Servidor offline (argumento inválido).", ex);
            return Offline(host, port, checkedAt, "Endereço ou porta inválidos.");
        }
        catch (Exception ex)
        {
            _logger.Error("Servidor offline.", ex);
            return Offline(host, port, checkedAt, "Não foi possível verificar o servidor.");
        }
    }

    private static ServerStatus Offline(string host, int port, DateTime checkedAt, string error) => new()
    {
        IsOnline = false,
        Host = host?.Trim() ?? string.Empty,
        Port = port,
        Ping = null,
        CheckedAt = checkedAt,
        ErrorMessage = error
    };
}
