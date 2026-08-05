namespace SkyrimRPLauncher.Models;

public static class LaunchModes
{
    public const string SkyMp = "SkyMp";
    public const string Vanilla = "Vanilla";

    public static string GetDisplayName(string mode) => mode switch
    {
        Vanilla => "Skyrim Vanilla",
        SkyMp => "SkyMP Multiplayer",
        _ => mode
    };

    public static bool IsKnown(string? mode) =>
        string.Equals(mode, SkyMp, StringComparison.OrdinalIgnoreCase) ||
        string.Equals(mode, Vanilla, StringComparison.OrdinalIgnoreCase);

    public static string Normalize(string? mode) =>
        string.Equals(mode, Vanilla, StringComparison.OrdinalIgnoreCase)
            ? Vanilla
            : SkyMp;
}
