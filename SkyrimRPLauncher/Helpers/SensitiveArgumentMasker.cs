using System.Text.RegularExpressions;

namespace SkyrimRPLauncher.Helpers;

/// <summary>
/// Prepara logs de argumentos para ocultar valores sensíveis no futuro.
/// Hoje apenas normaliza; regras de mascaramento podem ser adicionadas sem espalhar lógica.
/// </summary>
public static class SensitiveArgumentMasker
{
    private static readonly Regex FutureSecretPattern = new(
        @"(--?(?:password|token|secret|key|auth)\s+)(\S+)",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    public static string MaskForLog(string? arguments)
    {
        if (string.IsNullOrEmpty(arguments))
            return string.Empty;

        return FutureSecretPattern.Replace(arguments, "$1***");
    }
}
