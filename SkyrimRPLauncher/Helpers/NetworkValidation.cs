using System.IO;

namespace SkyrimRPLauncher.Helpers;

public static class NetworkValidation
{
    public static bool IsValidPort(int port) => port is >= 1 and <= 65535;

    public static bool IsValidHost(string? host)
    {
        if (string.IsNullOrWhiteSpace(host))
            return false;

        host = host.Trim();
        if (host.Length > 253)
            return false;

        // Bloqueia espaços e caracteres claramente inválidos para host/IP.
        foreach (var c in host)
        {
            if (char.IsWhiteSpace(c) || c is '/' or '\\' or ':' or '?' or '#')
                return false;
        }

        return true;
    }

    public static bool IsValidHttpBaseUrl(string? url)
    {
        if (string.IsNullOrWhiteSpace(url))
            return false;

        if (!Uri.TryCreate(url.Trim(), UriKind.Absolute, out var uri))
            return false;

        return (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps)
               && !string.IsNullOrWhiteSpace(uri.Host);
    }

    public static bool IsLoopbackHost(string? host)
    {
        if (string.IsNullOrWhiteSpace(host))
            return true;

        host = host.Trim();
        return host is "127.0.0.1" or "localhost" or "::1" or "0.0.0.0";
    }

    /// <summary>
    /// Se a API ainda aponta para localhost e o servidor de jogo é remoto,
    /// sugere http://{servidor}:8080.
    /// </summary>
    public static string SuggestApiBaseUrl(string serverAddress, string? currentApiBaseUrl)
    {
        var current = (currentApiBaseUrl ?? string.Empty).Trim().TrimEnd('/');
        var isLocalApi = string.IsNullOrWhiteSpace(current)
                         || current.Contains("127.0.0.1", StringComparison.OrdinalIgnoreCase)
                         || current.Contains("localhost", StringComparison.OrdinalIgnoreCase);

        if (!isLocalApi || !IsValidHost(serverAddress) || IsLoopbackHost(serverAddress))
            return string.IsNullOrWhiteSpace(current) ? "http://127.0.0.1:8080" : current;

        return $"http://{serverAddress.Trim()}:8080";
    }

    public static bool PathLooksAccessible(string? path)
    {
        if (string.IsNullOrWhiteSpace(path))
            return false;

        try
        {
            var full = Path.GetFullPath(path);
            return Directory.Exists(full) || File.Exists(full);
        }
        catch
        {
            return false;
        }
    }
}
