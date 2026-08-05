using System.IO;
using System.Security.Cryptography;
using System.Text;
using SkyrimRPLauncher.Helpers;
using SkyrimRPLauncher.Services.Interfaces;

namespace SkyrimRPLauncher.Services;

public sealed class SecureTokenStorageService : ISecureTokenStorageService
{
    private static string TokenFilePath =>
        Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "SkyrimRP",
            "Launcher",
            "refresh.dpapi");

    public void SaveRefreshToken(string refreshToken)
    {
        var dir = Path.GetDirectoryName(TokenFilePath)!;
        Directory.CreateDirectory(dir);
        var bytes = Encoding.UTF8.GetBytes(refreshToken);
        var protectedBytes = ProtectedData.Protect(bytes, optionalEntropy: null, DataProtectionScope.CurrentUser);
        File.WriteAllBytes(TokenFilePath, protectedBytes);
    }

    public string? LoadRefreshToken()
    {
        if (!File.Exists(TokenFilePath))
            return null;
        try
        {
            var protectedBytes = File.ReadAllBytes(TokenFilePath);
            var bytes = ProtectedData.Unprotect(protectedBytes, optionalEntropy: null, DataProtectionScope.CurrentUser);
            return Encoding.UTF8.GetString(bytes);
        }
        catch
        {
            return null;
        }
    }

    public void ClearRefreshToken()
    {
        if (File.Exists(TokenFilePath))
            File.Delete(TokenFilePath);
    }
}
