using System.Text.RegularExpressions;
using SkyrimRPLauncher.Models;

namespace SkyrimRPLauncher.Helpers;

/// <summary>Parser simples de ranges npm-like: *, &gt;=x &lt;y, =x, x.y.z</summary>
public static class ModVersionRange
{
    public static bool IsSatisfied(string? version, string? range)
    {
        if (!VersionCompare.TryParse(version, out var ver))
            return false;

        var r = (range ?? "*").Trim();
        if (r is "*" or "")
            return true;

        if (VersionCompare.TryParse(r, out var exact) && !r.Contains('>') && !r.Contains('<') && !r.Contains('='))
            return ver == exact;

        var parts = Regex.Split(r, @"\s+").Where(p => !string.IsNullOrWhiteSpace(p)).ToArray();
        foreach (var part in parts)
        {
            if (!TryMatchConstraint(ver, part))
                return false;
        }

        return true;
    }

    private static bool TryMatchConstraint(Version ver, string constraint)
    {
        var c = constraint.Trim();
        if (c.StartsWith(">=", StringComparison.Ordinal))
            return VersionCompare.TryParse(c[2..], out var min) && ver >= min;
        if (c.StartsWith("<=", StringComparison.Ordinal))
            return VersionCompare.TryParse(c[2..], out var max) && ver <= max;
        if (c.StartsWith(">", StringComparison.Ordinal))
            return VersionCompare.TryParse(c[1..], out var gt) && ver > gt;
        if (c.StartsWith("<", StringComparison.Ordinal))
            return VersionCompare.TryParse(c[1..], out var lt) && ver < lt;
        if (c.StartsWith("=", StringComparison.Ordinal))
            return VersionCompare.TryParse(c[1..], out var eq) && ver == eq;
        return VersionCompare.TryParse(c, out var exact) && ver == exact;
    }
}
