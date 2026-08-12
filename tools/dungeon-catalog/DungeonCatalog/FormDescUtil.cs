using Mutagen.Bethesda.Plugins;

namespace DungeonCatalog;

/// <summary>
/// SkyMP FormDesc: "{shortFormIdHex}:{PluginFile}" (no leading zeros required).
/// </summary>
public static class FormDescUtil
{
    public static string FromFormKey(FormKey key)
    {
        if (key.IsNull) throw new ArgumentException("FormKey is null", nameof(key));
        var hex = key.ID.ToString("x");
        var file = key.ModKey.FileName.String;
        return $"{hex}:{file}";
    }

    public static string Normalize(string desc)
    {
        return (desc ?? "").Trim().ToLowerInvariant();
    }
}
