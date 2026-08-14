using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Mutagen.Bethesda;
using Mutagen.Bethesda.Plugins;
using Mutagen.Bethesda.Plugins.Binary.Parameters;
using Mutagen.Bethesda.Plugins.Cache;
using Mutagen.Bethesda.Plugins.Order;
using Mutagen.Bethesda.Plugins.Records;
using Mutagen.Bethesda.Skyrim;
using Mutagen.Bethesda.Strings;

namespace DungeonCatalog;

public static class ItemCatalogGenerator
{
    public static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    public static ItemCatalogRoot Generate(
        string dataPath,
        IReadOnlyList<string> loadOrder,
        DateTimeOffset? generatedAt = null)
    {
        if (string.IsNullOrWhiteSpace(dataPath) || !Directory.Exists(dataPath))
        {
            throw new DirectoryNotFoundException($"Skyrim Data path not found: {dataPath}");
        }

        if (loadOrder == null || loadOrder.Count == 0)
        {
            throw new ArgumentException("loadOrder must contain at least one plugin", nameof(loadOrder));
        }

        var disposables = new List<IDisposable>();
        try
        {
            var mods = new List<ISkyrimModGetter>();
            var pluginNames = new List<string>();

            foreach (var pluginName in loadOrder)
            {
                var pluginPath = Path.Combine(dataPath, pluginName);
                if (!File.Exists(pluginPath))
                {
                    throw new FileNotFoundException($"Plugin missing in Data path: {pluginName}", pluginPath);
                }

                Console.WriteLine($"Found {pluginName}");
                pluginNames.Add(pluginName);

                var mod = SkyrimMod.CreateFromBinaryOverlay(
                    pluginPath,
                    SkyrimRelease.SkyrimSE,
                    BinaryReadParameters.Default);
                if (mod is IDisposable d) disposables.Add(d);
                mods.Add(mod);
            }

            var loadOrderObj = new LoadOrder<ISkyrimModGetter>(mods);
            var linkCache = loadOrderObj.ToImmutableLinkCache();
            var itemsByCanonical = new Dictionary<string, DiscoveredItem>(StringComparer.Ordinal);

            foreach (var rec in loadOrderObj.PriorityOrder.Weapon().WinningOverrides())
            {
                var playable = !rec.MajorFlags.HasFlag(Weapon.MajorFlag.NonPlayable);
                double? weight = null;
                int? value = null;
                if (rec.BasicStats != null)
                {
                    weight = rec.BasicStats.Weight;
                    value = unchecked((int)rec.BasicStats.Value);
                }
                Upsert(itemsByCanonical, BuildItem(
                    rec, "WEAP", ResolveName(rec.Name), rec.EditorID, weight, value,
                    stackableDefault: false, playable: playable, questItem: false, keywords: ResolveKeywords(rec.Keywords, linkCache)));
            }

            foreach (var rec in loadOrderObj.PriorityOrder.Armor().WinningOverrides())
            {
                var playable = !rec.MajorFlags.HasFlag(Armor.MajorFlag.NonPlayable);
                Upsert(itemsByCanonical, BuildItem(
                    rec, "ARMO", ResolveName(rec.Name), rec.EditorID, rec.Weight, (int?)rec.Value,
                    stackableDefault: false, playable: playable, questItem: false, keywords: ResolveKeywords(rec.Keywords, linkCache)));
            }

            foreach (var rec in loadOrderObj.PriorityOrder.Ingestible().WinningOverrides())
            {
                Upsert(itemsByCanonical, BuildItem(
                    rec, "ALCH", ResolveName(rec.Name), rec.EditorID, rec.Weight, (int?)rec.Value,
                    stackableDefault: true, playable: true, questItem: false, keywords: ResolveKeywords(rec.Keywords, linkCache)));
            }

            foreach (var rec in loadOrderObj.PriorityOrder.Ingredient().WinningOverrides())
            {
                Upsert(itemsByCanonical, BuildItem(
                    rec, "INGR", ResolveName(rec.Name), rec.EditorID, rec.Weight, (int?)rec.Value,
                    stackableDefault: true, playable: true, questItem: false, keywords: ResolveKeywords(rec.Keywords, linkCache)));
            }

            foreach (var rec in loadOrderObj.PriorityOrder.MiscItem().WinningOverrides())
            {
                // Mutagen 0.49 exposes MISC quest-ness inconsistently; detect via editor/name heuristics + major flags.
                var quest = LooksQuestMisc(rec);
                Upsert(itemsByCanonical, BuildItem(
                    rec, "MISC", ResolveName(rec.Name), rec.EditorID, rec.Weight, (int?)rec.Value,
                    stackableDefault: true, playable: true, questItem: quest, keywords: ResolveKeywords(rec.Keywords, linkCache)));
            }

            foreach (var rec in loadOrderObj.PriorityOrder.Ammunition().WinningOverrides())
            {
                var playable = !rec.Flags.HasFlag(Ammunition.Flag.NonPlayable);
                Upsert(itemsByCanonical, BuildItem(
                    rec, "AMMO", ResolveName(rec.Name), rec.EditorID, (double?)rec.Weight, (int?)rec.Value,
                    stackableDefault: true, playable: playable, questItem: false, keywords: ResolveKeywords(rec.Keywords, linkCache)));
            }

            foreach (var rec in loadOrderObj.PriorityOrder.Book().WinningOverrides())
            {
                Upsert(itemsByCanonical, BuildItem(
                    rec, "BOOK", ResolveName(rec.Name), rec.EditorID, rec.Weight, (int?)rec.Value,
                    stackableDefault: false, playable: true, questItem: false, keywords: ResolveKeywords(rec.Keywords, linkCache)));
            }

            foreach (var rec in loadOrderObj.PriorityOrder.Key().WinningOverrides())
            {
                Upsert(itemsByCanonical, BuildItem(
                    rec, "KEYM", ResolveName(rec.Name), rec.EditorID, rec.Weight, (int?)rec.Value,
                    stackableDefault: true, playable: true, questItem: false, keywords: null));
            }

            foreach (var rec in loadOrderObj.PriorityOrder.Scroll().WinningOverrides())
            {
                Upsert(itemsByCanonical, BuildItem(
                    rec, "SCRL", ResolveName(rec.Name), rec.EditorID, rec.Weight, (int?)rec.Value,
                    stackableDefault: true, playable: true, questItem: false, keywords: ResolveKeywords(rec.Keywords, linkCache)));
            }

            foreach (var rec in loadOrderObj.PriorityOrder.SoulGem().WinningOverrides())
            {
                Upsert(itemsByCanonical, BuildItem(
                    rec, "SLGM", ResolveName(rec.Name), rec.EditorID, rec.Weight, (int?)rec.Value,
                    stackableDefault: true, playable: true, questItem: false, keywords: ResolveKeywords(rec.Keywords, linkCache)));
            }

            foreach (var rec in loadOrderObj.PriorityOrder.Light().WinningOverrides())
            {
                if (!rec.Flags.HasFlag(Light.Flag.CanBeCarried))
                    continue;
                Upsert(itemsByCanonical, BuildItem(
                    rec, "LIGH", ResolveName(rec.Name), rec.EditorID, (double?)rec.Weight, (int?)rec.Value,
                    stackableDefault: false, playable: true, questItem: false, keywords: null));
            }

            var items = itemsByCanonical.Values
                .OrderBy(i => i.Plugin, StringComparer.OrdinalIgnoreCase)
                .ThenBy(i => i.LocalFormId, StringComparer.Ordinal)
                .ToList();

            var stats = BuildStats(pluginNames, items);
            var root = new ItemCatalogRoot
            {
                SchemaVersion = 1,
                GeneratedAt = (generatedAt ?? DateTimeOffset.UtcNow).ToString("O"),
                Plugins = pluginNames,
                Stats = stats,
                Items = items,
            };
            root.CatalogSha256 = ComputeCatalogSha256(root);
            return root;
        }
        finally
        {
            foreach (var d in disposables) d.Dispose();
        }
    }

    public static string Serialize(ItemCatalogRoot root) =>
        JsonSerializer.Serialize(root, JsonOptions);

    public static string FormatReport(ItemCatalogRoot root)
    {
        var sb = new StringBuilder();
        sb.AppendLine($"Plugins processed: {root.Stats.PluginsProcessed}");
        sb.AppendLine();
        sb.AppendLine("Discovered:");
        foreach (var kv in root.Stats.ByRecordType.OrderBy(k => k.Key, StringComparer.Ordinal))
            sb.AppendLine($"  {kv.Key}: {kv.Value}");
        sb.AppendLine();
        sb.AppendLine($"Enabled: {root.Stats.Enabled}");
        sb.AppendLine($"Disabled by policy: {root.Stats.DisabledByPolicy}");
        sb.AppendLine($"Total inventory items: {root.Stats.Discovered}");
        sb.AppendLine($"catalog_sha256: {root.CatalogSha256}");
        return sb.ToString();
    }

    public static string CanonicalIdFromFormKey(FormKey key)
    {
        if (key.IsNull) throw new ArgumentException("FormKey is null", nameof(key));
        return $"{key.ModKey.FileName.String}:{key.ID:X8}";
    }

    static void Upsert(Dictionary<string, DiscoveredItem> sink, DiscoveredItem item)
    {
        ApplyDefaultPolicy(item);
        sink[item.CanonicalId] = item;
    }

    static DiscoveredItem BuildItem(
        IMajorRecordGetter rec,
        string recordType,
        string? name,
        string? editorId,
        double? weight,
        int? value,
        bool stackableDefault,
        bool playable,
        bool questItem,
        List<string>? keywords)
    {
        var formKey = rec.FormKey;
        var plugin = formKey.ModKey.FileName.String;
        var local = formKey.ID;
        var canonical = CanonicalIdFromFormKey(formKey);
        var edid = string.IsNullOrWhiteSpace(editorId) ? null : editorId;
        var display = !string.IsNullOrWhiteSpace(name) ? name!.Trim()
            : edid ?? canonical;

        return new DiscoveredItem
        {
            CanonicalId = canonical,
            Plugin = plugin,
            LocalFormId = local.ToString("X8"),
            BaseId = unchecked((int)local),
            RecordType = recordType,
            EditorId = edid,
            Name = display,
            Weight = weight,
            Value = value,
            Stackable = stackableDefault,
            Playable = playable,
            QuestItem = questItem,
            Keywords = keywords is { Count: > 0 } ? keywords : null,
            Discovered = true,
        };
    }

    static string? ResolveName(ITranslatedStringGetter? name)
    {
        try
        {
            var s = name?.String;
            return string.IsNullOrWhiteSpace(s) ? null : s.Trim();
        }
        catch
        {
            return null;
        }
    }

    static List<string>? ResolveKeywords(
        IReadOnlyList<IFormLinkGetter<IKeywordGetter>>? keywords,
        ILinkCache linkCache)
    {
        if (keywords is not { Count: > 0 }) return null;
        var list = keywords
            .Select(k =>
            {
                if (k.TryResolve(linkCache, out var resolved) && !string.IsNullOrWhiteSpace(resolved.EditorID))
                    return resolved.EditorID!;
                return k.FormKey.ToString();
            })
            .Where(s => !string.IsNullOrWhiteSpace(s))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderBy(s => s, StringComparer.OrdinalIgnoreCase)
            .ToList();
        return list.Count == 0 ? null : list;
    }

    static bool LooksQuestMisc(IMiscItemGetter rec)
    {
        var edid = rec.EditorID ?? "";
        var name = ResolveName(rec.Name) ?? "";
        var hay = $"{edid} {name}".ToLowerInvariant();
        if (hay.Contains("quest")) return true;
        // Common Skyrim quest-item editor prefixes / patterns
        if (edid.StartsWith("MS", StringComparison.OrdinalIgnoreCase) && hay.Contains("item"))
            return false;
        return false;
    }

    static void ApplyDefaultPolicy(DiscoveredItem item)
    {
        item.Enabled = true;
        item.Tradeable = true;
        item.Droppable = true;
        item.Sellable = true;
        item.Buyable = true;
        item.DisabledReason = null;

        if (item.RecordType == "KEYM")
        {
            item.Tradeable = false;
            item.Droppable = false;
            item.Sellable = false;
        }

        if (item.QuestItem)
        {
            item.Tradeable = false;
            item.Droppable = false;
            item.Sellable = false;
            item.Buyable = false;
        }

        if (!item.Playable)
        {
            item.Enabled = false;
            item.DisabledReason = "non_playable";
            return;
        }

        if (LooksInternal(item))
        {
            item.Enabled = false;
            item.DisabledReason = "internal_or_test";
        }
    }

    static bool LooksInternal(DiscoveredItem item)
    {
        var edid = item.EditorId ?? "";
        var name = item.Name ?? "";
        var hay = $"{edid} {name}".ToLowerInvariant();
        if (string.Equals(edid, "Dummy", StringComparison.OrdinalIgnoreCase))
            return true;
        if (hay.Contains("do not use") || hay.Contains("donotuse"))
            return true;
        if (edid.StartsWith("AAA", StringComparison.OrdinalIgnoreCase))
            return true;
        if (edid.StartsWith("Test", StringComparison.OrdinalIgnoreCase) && hay.Contains("test"))
            return true;
        return false;
    }

    static ItemCatalogStats BuildStats(IReadOnlyList<string> plugins, List<DiscoveredItem> items)
    {
        var stats = new ItemCatalogStats
        {
            PluginsProcessed = plugins.Count,
            Discovered = items.Count,
            Enabled = items.Count(i => i.Enabled),
            DisabledByPolicy = items.Count(i => !i.Enabled),
        };
        foreach (var item in items)
        {
            stats.ByRecordType.TryGetValue(item.RecordType, out var c);
            stats.ByRecordType[item.RecordType] = c + 1;
            stats.ByPlugin.TryGetValue(item.Plugin, out var p);
            stats.ByPlugin[item.Plugin] = p + 1;
        }
        return stats;
    }

    static string ComputeCatalogSha256(ItemCatalogRoot root)
    {
        var payload = new
        {
            schema_version = root.SchemaVersion,
            plugins = root.Plugins,
            items = root.Items.Select(i => new
            {
                i.CanonicalId,
                i.Plugin,
                i.LocalFormId,
                i.RecordType,
                i.EditorId,
                i.Name,
                i.Weight,
                i.Value,
                i.Stackable,
                i.Playable,
                i.QuestItem,
                i.Discovered,
                i.Enabled,
                i.Tradeable,
                i.Droppable,
                i.Sellable,
                i.Buyable,
                i.DisabledReason,
                i.Keywords,
            }),
        };
        var json = JsonSerializer.Serialize(payload, new JsonSerializerOptions
        {
            DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
            WriteIndented = false,
        });
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(json));
        return Convert.ToHexString(hash).ToLowerInvariant();
    }
}
