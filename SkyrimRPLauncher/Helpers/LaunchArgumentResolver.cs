using System.Text;
using System.Text.RegularExpressions;
using SkyrimRPLauncher.Models;

namespace SkyrimRPLauncher.Helpers;

public sealed class LaunchArgumentResolver
{
    private static readonly Regex PlaceholderRegex = new(
        @"\{([A-Za-z][A-Za-z0-9]*)\}",
        RegexOptions.Compiled);

    private static readonly HashSet<string> KnownPlaceholders = new(StringComparer.OrdinalIgnoreCase)
    {
        "serverAddress",
        "serverPort",
        "skyrimPath",
        "clientPath"
    };

    public ArgumentResolveResult Resolve(
        string? template,
        string? serverAddress,
        int? serverPort,
        string? skyrimPath,
        string? clientPath)
    {
        var input = template ?? string.Empty;
        if (string.IsNullOrWhiteSpace(input))
            return ArgumentResolveResult.Ok(string.Empty, Array.Empty<string>());

        foreach (Match match in PlaceholderRegex.Matches(input))
        {
            var name = match.Groups[1].Value;
            if (!KnownPlaceholders.Contains(name))
            {
                return ArgumentResolveResult.Fail(
                    $"Placeholder desconhecido nos argumentos: {{{name}}}.",
                    name);
            }
        }

        var resolved = PlaceholderRegex.Replace(input, match =>
        {
            var name = match.Groups[1].Value;
            return name.ToLowerInvariant() switch
            {
                "serveraddress" => serverAddress ?? string.Empty,
                "serverport" => serverPort?.ToString() ?? string.Empty,
                "skyrimpath" => skyrimPath ?? string.Empty,
                "clientpath" => clientPath ?? string.Empty,
                _ => match.Value
            };
        });

        var tokens = ArgumentTokenizer.Tokenize(resolved);
        return ArgumentResolveResult.Ok(resolved, tokens);
    }
}

public static class ArgumentTokenizer
{
    public static IReadOnlyList<string> Tokenize(string arguments)
    {
        var result = new List<string>();
        if (string.IsNullOrWhiteSpace(arguments))
            return result;

        var current = new StringBuilder();
        var inQuotes = false;

        for (var i = 0; i < arguments.Length; i++)
        {
            var c = arguments[i];

            if (c == '"')
            {
                inQuotes = !inQuotes;
                continue;
            }

            if (char.IsWhiteSpace(c) && !inQuotes)
            {
                if (current.Length > 0)
                {
                    result.Add(current.ToString());
                    current.Clear();
                }

                continue;
            }

            current.Append(c);
        }

        if (inQuotes)
            throw new FormatException("Argumentos inválidos: aspas não fechadas.");

        if (current.Length > 0)
            result.Add(current.ToString());

        return result;
    }
}
