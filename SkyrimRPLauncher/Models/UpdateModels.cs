namespace SkyrimRPLauncher.Models;

public enum ApplicationUpdateState
{
    Idle,
    Checking,
    UpdateAvailable,
    Downloading,
    ReadyToApply,
    Applying,
    UpToDate,
    Failed,
    Cancelled,
    NotInstalled
}

public sealed class ApplicationUpdateInfo
{
    public string Version { get; init; } = string.Empty;
    public string Channel { get; init; } = UpdateChannels.Stable;
    public bool IsMandatory { get; init; }
    public string? MinimumSupportedVersion { get; init; }
    public string? ReleaseNotes { get; init; }
    public DateTimeOffset? PublishedAt { get; init; }
    public object? NativePayload { get; init; }
}

public sealed class ApplicationUpdateResult
{
    public bool Success { get; init; }
    public ApplicationUpdateState State { get; init; }
    public string? ErrorMessage { get; init; }
    public int ProgressPercent { get; init; }

    public static ApplicationUpdateResult Ok(ApplicationUpdateState state, int progress = 100) =>
        new() { Success = true, State = state, ProgressPercent = progress };

    public static ApplicationUpdateResult Fail(string message, ApplicationUpdateState state = ApplicationUpdateState.Failed) =>
        new() { Success = false, State = state, ErrorMessage = message };
}

public sealed class LauncherVersionPolicy
{
    public string LatestVersion { get; init; } = string.Empty;
    public string MinimumSupportedVersion { get; init; } = string.Empty;
    public bool Mandatory { get; init; }
    public string Message { get; init; } = string.Empty;
    public string UpdateUrl { get; init; } = string.Empty;
}

public static class UpdateChannels
{
    public const string Stable = "stable";
    public const string Beta = "beta";
    public const string Development = "development";

    public static readonly IReadOnlyList<string> All = new[] { Stable, Beta, Development };

    public static string Normalize(string? channel)
    {
        var c = (channel ?? Stable).Trim().ToLowerInvariant();
        return All.Contains(c) ? c : Stable;
    }

    public static bool IsValid(string? channel) =>
        !string.IsNullOrWhiteSpace(channel) && All.Contains(channel.Trim().ToLowerInvariant());
}

public static class VersionCompare
{
    public static bool TryParse(string? text, out Version version)
    {
        version = new Version(0, 0, 0);
        if (string.IsNullOrWhiteSpace(text))
            return false;

        var cleaned = text.Trim();
        var plus = cleaned.IndexOf('+');
        if (plus >= 0)
            cleaned = cleaned[..plus];
        var dash = cleaned.IndexOf('-');
        if (dash >= 0)
            cleaned = cleaned[..dash];

        return Version.TryParse(cleaned, out version!);
    }

    public static int Compare(string? a, string? b)
    {
        var hasA = TryParse(a, out var va);
        var hasB = TryParse(b, out var vb);
        if (!hasA && !hasB) return 0;
        if (!hasA) return -1;
        if (!hasB) return 1;
        return va.CompareTo(vb);
    }

    public static bool IsNewer(string? candidate, string? current) =>
        Compare(candidate, current) > 0;

    public static bool IsBelowMinimum(string? installed, string? minimumSupported)
    {
        if (string.IsNullOrWhiteSpace(minimumSupported))
            return false;
        return Compare(installed, minimumSupported) < 0;
    }
}
