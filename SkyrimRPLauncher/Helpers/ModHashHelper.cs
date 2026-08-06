using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace SkyrimRPLauncher.Helpers;

public static class ModHashHelper
{
    public static async Task<string> Sha256FileAsync(string path, CancellationToken cancellationToken = default)
    {
        await using var stream = new FileStream(
            path, FileMode.Open, FileAccess.Read, FileShare.Read, 1024 * 128, useAsync: true);
        var hash = await SHA256.HashDataAsync(stream, cancellationToken).ConfigureAwait(false);
        return Convert.ToHexString(hash);
    }

    public static string Sha256Bytes(byte[] data)
    {
        var hash = SHA256.HashData(data);
        return Convert.ToHexString(hash);
    }

    public static string Sha256Utf8(string text)
    {
        var bytes = Encoding.UTF8.GetBytes(text);
        return Sha256Bytes(bytes);
    }

    public static bool EqualsHex(string? a, string? b) =>
        string.Equals(
            (a ?? string.Empty).Trim(),
            (b ?? string.Empty).Trim(),
            StringComparison.OrdinalIgnoreCase);

    public static string NormalizeRel(string relativePath)
    {
        var p = (relativePath ?? string.Empty).Replace('\\', '/').Trim().TrimStart('/');
        while (p.Contains("//", StringComparison.Ordinal))
            p = p.Replace("//", "/", StringComparison.Ordinal);
        return p;
    }
}
