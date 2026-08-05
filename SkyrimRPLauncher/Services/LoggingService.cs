using System.IO;
using System.Text;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class LoggingService : ILoggingService
{
    private readonly object _sync = new();

    public LoggingService()
    {
        try
        {
            AppPaths.EnsureDirectories();
        }
        catch
        {
            // Evita falha na construção se o diretório não puder ser criado ainda.
        }
    }

    public void Info(string message) => Write("INFO", message);

    public void Warning(string message) => Write("WARN", message);

    public void Error(string message, Exception? exception = null)
    {
        var detail = exception is null
            ? message
            : $"{message} | {exception.GetType().Name}: {exception.Message}";
        Write("ERROR", detail);
    }

    private void Write(string level, string message)
    {
        try
        {
            AppPaths.EnsureDirectories();
            var line = $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} [{level}] {message}{Environment.NewLine}";

            lock (_sync)
            {
                File.AppendAllText(AppPaths.LogFilePath, line, Encoding.UTF8);
            }
        }
        catch
        {
            // Logging nunca deve derrubar a aplicação.
        }
    }
}

