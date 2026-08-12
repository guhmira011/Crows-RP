using System.Text.RegularExpressions;
using Mutagen.Bethesda;
using Mutagen.Bethesda.Plugins;
using Mutagen.Bethesda.Plugins.Binary.Parameters;
using Mutagen.Bethesda.Plugins.Cache;
using Mutagen.Bethesda.Plugins.Order;
using Mutagen.Bethesda.Plugins.Records;
using Mutagen.Bethesda.Skyrim;
using Noggog;

namespace DungeonCatalog;

public static class EnemyCatalogGenerator
{
    public static EnemyCatalogRoot Generate(
        string dataPath,
        IReadOnlyList<string> loadOrder,
        DateTimeOffset? generatedAt = null)
    {
        if (string.IsNullOrWhiteSpace(dataPath) || !Directory.Exists(dataPath))
            throw new DirectoryNotFoundException($"Skyrim Data path not found: {dataPath}");
        if (loadOrder == null || loadOrder.Count == 0)
            throw new ArgumentException("loadOrder required", nameof(loadOrder));

        var disposables = new List<IDisposable>();
        try
        {
            var mods = new List<ISkyrimModGetter>();
            foreach (var pluginName in loadOrder)
            {
                var pluginPath = Path.Combine(dataPath, pluginName);
                if (!File.Exists(pluginPath))
                    throw new FileNotFoundException($"Plugin missing: {pluginName}", pluginPath);
                var mod = SkyrimMod.CreateFromBinaryOverlay(
                    pluginPath, SkyrimRelease.SkyrimSE, BinaryReadParameters.Default);
                if (mod is IDisposable d) disposables.Add(d);
                mods.Add(mod);
            }

            var loadOrderObj = new LoadOrder<ISkyrimModGetter>(mods);
            var linkCache = loadOrderObj.ToImmutableLinkCache();

            var entries = new List<EnemyCatalogEntry>();
            var analyzed = 0;

            foreach (var npcCtx in loadOrderObj.PriorityOrder.Npc().WinningOverrides())
            {
                analyzed++;
                var entry = Classify(npcCtx, linkCache);
                if (entry != null) entries.Add(entry);
            }

            entries = entries
                .OrderBy(e => e.Family, StringComparer.Ordinal)
                .ThenBy(e => e.Rank)
                .ThenBy(e => e.EditorId ?? e.Id, StringComparer.Ordinal)
                .ToList();

            var stats = new EnemyCatalogStats { Analyzed = analyzed };
            foreach (var e in entries)
            {
                switch (e.SpawnSafety)
                {
                    case "SAFE": stats.Safe++; break;
                    case "REVIEW": stats.Review++; break;
                    default: stats.Excluded++; break;
                }
                if (!stats.ByFamily.ContainsKey(e.Family)) stats.ByFamily[e.Family] = 0;
                stats.ByFamily[e.Family]++;
            }

            return new EnemyCatalogRoot
            {
                Version = 1,
                GeneratedAt = (generatedAt ?? DateTimeOffset.UtcNow).ToString("O"),
                LoadOrder = loadOrder.ToList(),
                Stats = stats,
                Entries = entries,
            };
        }
        finally
        {
            foreach (var d in disposables) d.Dispose();
        }
    }

    public static string Serialize(EnemyCatalogRoot root) =>
        System.Text.Json.JsonSerializer.Serialize(root, CatalogGenerator.JsonOptions);

    private static EnemyCatalogEntry? Classify(INpcGetter npc, ILinkCache linkCache)
    {
        var editorId = npc.EditorID?.ToString() ?? "";
        var name = npc.Name?.String;
        var formDesc = FormDescUtil.FromFormKey(npc.FormKey);
        var plugin = npc.FormKey.ModKey.FileName.String;
        var id = string.IsNullOrWhiteSpace(editorId)
            ? formDesc.Replace(':', '_')
            : editorId;

        // Skip templates / leveled / player / animals that aren't combat
        if (string.IsNullOrWhiteSpace(editorId) && string.IsNullOrWhiteSpace(name))
            return null;
        if (Regex.IsMatch(editorId, @"^(AudioTemplate|Skin|Test|Dummy|Markarth|Whiterun|Solitude|Riften|Windhelm)", RegexOptions.IgnoreCase))
            return null;

        string? raceEdid = null;
        if (!npc.Race.IsNull && npc.Race.TryResolve(linkCache, out var race))
            raceEdid = race.EditorID?.ToString();

        var flags = npc.Configuration.Flags;
        var isUnique = flags.HasFlag(NpcConfiguration.Flag.Unique);
        var isEssential = flags.HasFlag(NpcConfiguration.Flag.Essential);
        var isProtected = flags.HasFlag(NpcConfiguration.Flag.Protected);
        var isSummonable = flags.HasFlag(NpcConfiguration.Flag.Summonable);
        var isGhost = flags.HasFlag(NpcConfiguration.Flag.IsGhost);

        var familyRank = InferFamilyRank(editorId, name, raceEdid);
        if (familyRank == null)
        {
            // Only keep records we can classify into requested families.
            return null;
        }

        var (family, rank, maxPerRun, boss) = familyRank.Value;
        string safety = "SAFE";
        string? notes = null;

        if (isUnique || isEssential || isProtected)
        {
            safety = "EXCLUDED";
            notes = "unique/essential/protected";
        }
        else if (IsNamedOrQuestLike(editorId, name))
        {
            safety = "EXCLUDED";
            notes = "named_or_quest_like";
        }
        else if (IsDragonPriest(editorId, name))
        {
            safety = "EXCLUDED";
            boss = true;
            notes = "dragon_priest_not_common";
        }
        else if (IsHagraven(editorId, name))
        {
            boss = true;
            safety = "REVIEW";
            notes = "hagraven_elite";
        }
        else if (IsCenturionMaster(editorId, name))
        {
            boss = true;
            safety = "REVIEW";
            notes = "centurion_master_boss";
            maxPerRun ??= 1;
        }
        else if (IsSummonOrGhost(editorId, isSummonable, isGhost))
        {
            safety = "REVIEW";
            notes = "summon_or_ghost";
        }
        else if (!editorId.StartsWith("Enc", StringComparison.OrdinalIgnoreCase)
                 && !editorId.StartsWith("Lvl", StringComparison.OrdinalIgnoreCase)
                 && !LooksLikeGenericCreature(editorId))
        {
            safety = "REVIEW";
            notes = "non_enc_prefix";
        }

        // Prefer Enc* over Lvl* for SAFE spawn (Lvl are leveled lists wrappers sometimes)
        if (editorId.StartsWith("Lvl", StringComparison.OrdinalIgnoreCase)
            && safety == "SAFE")
        {
            safety = "REVIEW";
            notes = "leveled_actor_wrapper";
        }

        if (boss && safety == "SAFE" && IsDragonPriest(editorId, name))
            safety = "EXCLUDED";

        return new EnemyCatalogEntry
        {
            Id = id,
            BaseFormDesc = formDesc,
            SourcePlugin = plugin,
            EditorId = string.IsNullOrWhiteSpace(editorId) ? null : editorId,
            Name = name,
            Family = family,
            Rank = rank,
            SpawnSafety = safety,
            MaxPerRun = maxPerRun,
            BossCandidate = boss,
            RaceEditorId = raceEdid,
            Notes = notes,
        };
    }

    private static bool LooksLikeGenericCreature(string editorId) =>
        Regex.IsMatch(editorId, @"^(Enc|DLC\d*Enc|cr|Critter)", RegexOptions.IgnoreCase);

    private static bool IsNamedOrQuestLike(string editorId, string? name)
    {
        if (Regex.IsMatch(editorId, @"Companion|Follower|Player|Jarl|Vendor|Freeform|Unique|Named", RegexOptions.IgnoreCase))
            return true;
        if (Regex.IsMatch(editorId, @"Boss", RegexOptions.IgnoreCase))
            return true;
        // Quest prefixes as whole tokens in editor id (not substrings of EncWolf etc.)
        if (Regex.IsMatch(editorId, @"(^|_)(MQ|TG|CW|DB|DA|MS)([A-Z0-9_]|$)", RegexOptions.IgnoreCase))
            return true;
        if (editorId.StartsWith("dun", StringComparison.OrdinalIgnoreCase))
            return true;
        // Generic encounter bases are never "named"
        if (Regex.IsMatch(editorId, @"^Enc[A-Za-z0-9]+$", RegexOptions.IgnoreCase))
            return false;
        if (Regex.IsMatch(editorId, @"^DLC\d*Enc[A-Za-z0-9]+$", RegexOptions.IgnoreCase))
            return false;
        return false;
    }

    private static bool IsDragonPriest(string editorId, string? name) =>
        Regex.IsMatch(editorId, @"DragonPriest", RegexOptions.IgnoreCase)
        || Regex.IsMatch(name ?? "", @"^Dragon Priest$", RegexOptions.IgnoreCase);

    private static bool IsHagraven(string editorId, string? name) =>
        Regex.IsMatch(editorId + (name ?? ""), @"Hagraven", RegexOptions.IgnoreCase);

    private static bool IsCenturionMaster(string editorId, string? name) =>
        Regex.IsMatch(editorId + (name ?? ""), @"CenturionMaster|DwarvenCenturionMaster", RegexOptions.IgnoreCase);

    private static bool IsSummonOrGhost(string editorId, bool summonable, bool ghost) =>
        summonable || ghost || Regex.IsMatch(editorId, @"Summon|Ghost|Spirit", RegexOptions.IgnoreCase);

    private static (string family, int rank, int? maxPerRun, bool boss)? InferFamilyRank(
        string editorId, string? name, string? raceEdid)
    {
        var hay = $"{editorId} {name} {raceEdid}".ToLowerInvariant();

        // Order matters — more specific first
        if (Regex.IsMatch(hay, @"chaurus"))
        {
            if (hay.Contains("hunter") && hay.Contains("fledgling")) return ("chaurus", 4, 2, false);
            if (hay.Contains("hunter")) return ("chaurus", 5, 2, false);
            if (hay.Contains("reaper")) return ("chaurus", 3, 3, false);
            return ("chaurus", 2, null, false);
        }

        if (Regex.IsMatch(hay, @"falmer"))
        {
            var m = Regex.Match(editorId, @"EncFalmer0?([1-5])", RegexOptions.IgnoreCase);
            if (m.Success && int.TryParse(m.Groups[1].Value, out var fr))
                return ("falmer", Math.Clamp(fr, 1, 5), null, false);
            if (hay.Contains("warmonger") || hay.Contains("shadowmaster")) return ("falmer", 5, null, false);
            if (hay.Contains("nightprowler") || hay.Contains("gloomlurker")) return ("falmer", 3, null, false);
            if (hay.Contains("skulker")) return ("falmer", 2, null, false);
            return ("falmer", 1, null, false);
        }

        if (Regex.IsMatch(hay, @"draugr") && !Regex.IsMatch(hay, @"dragonpriest"))
        {
            var m = Regex.Match(editorId, @"EncDraugr0?([1-5])", RegexOptions.IgnoreCase);
            if (m.Success && int.TryParse(m.Groups[1].Value, out var dr))
                return ("draugr", Math.Clamp(dr, 1, 5), dr >= 4 ? 2 : null, false);
            if (hay.Contains("deathoverlord") || hay.Contains("deathlord")) return ("draugr", 5, 2, false);
            if (hay.Contains("overlord") || hay.Contains("scourgelord")) return ("draugr", 4, 2, false);
            if (hay.Contains("scourge") || hay.Contains("wightlord")) return ("draugr", 3, null, false);
            if (hay.Contains("wight") || hay.Contains("restless"))
                return ("draugr", 2, null, false);
            return ("draugr", 1, null, false);
        }

        if (Regex.IsMatch(hay, @"dwarven|automaton|centurion|sphere"))
        {
            if (hay.Contains("centurion") && hay.Contains("master")) return ("dwemer", 5, 1, true);
            if (hay.Contains("centurion")) return ("dwemer", 5, 2, false);
            var sm = Regex.Match(editorId, @"EncDwarvenSphere0?([1-3])", RegexOptions.IgnoreCase);
            if (sm.Success && int.TryParse(sm.Groups[1].Value, out var sr))
            {
                // 01 sphere=3, 02 guardian=4, 03 master=4
                return ("dwemer", sr == 1 ? 3 : 4, 3, false);
            }
            var sp = Regex.Match(editorId, @"EncDwarvenSpider0?([1-3])", RegexOptions.IgnoreCase);
            if (sp.Success && int.TryParse(sp.Groups[1].Value, out var spr))
                return ("dwemer", Math.Clamp(spr, 1, 3), null, false);
            if (hay.Contains("sphere") && (hay.Contains("master") || hay.Contains("guardian")))
                return ("dwemer", 4, 3, false);
            if (hay.Contains("sphere")) return ("dwemer", 3, null, false);
            if (hay.Contains("spider") && hay.Contains("guardian")) return ("dwemer", 2, null, false);
            if (hay.Contains("spider")) return ("dwemer", 1, null, false);
            return ("dwemer", 2, null, false);
        }

        if (Regex.IsMatch(hay, @"frostbitespider|frostbite spider"))
        {
            if (hay.Contains("giant") || hay.Contains("large")) return ("spiders", 3, 3, false);
            return ("spiders", 2, null, false);
        }

        if (Regex.IsMatch(hay, @"\btroll\b") || hay.Contains("enctroll"))
        {
            if (hay.Contains("frost")) return ("trolls", 4, 2, false);
            return ("trolls", 3, 2, false);
        }

        if (Regex.IsMatch(hay, @"spriggan"))
        {
            if (hay.Contains("earth") || hay.Contains("matron") || hay.Contains("burnt"))
                return ("nature", 4, 2, false);
            return ("nature", 2, null, false);
        }

        if (Regex.IsMatch(hay, @"atronach|dremora"))
        {
            if (hay.Contains("storm")) return ("daedric", 4, 2, false);
            if (hay.Contains("frost")) return ("daedric", 3, 2, false);
            if (hay.Contains("flame") || hay.Contains("fire")) return ("daedric", 2, null, false);
            if (hay.Contains("dremora")) return ("daedric", 4, 2, false);
            return ("daedric", 3, 2, false);
        }

        if (Regex.IsMatch(hay, @"vampire|deathhound|gargoyle"))
        {
            if (hay.Contains("master") || hay.Contains("gargoyle")) return ("vampiric", 4, 2, false);
            if (hay.Contains("nightstalker") || hay.Contains("mistwalker")) return ("vampiric", 3, null, false);
            if (hay.Contains("deathhound") || hay.Contains("death hound")) return ("vampiric", 2, null, false);
            return ("vampiric", 2, null, false);
        }

        if (Regex.IsMatch(hay, @"forsworn|hagraven|briarheart"))
        {
            if (hay.Contains("hagraven") || hay.Contains("briarheart")) return ("forsworn", 5, 1, true);
            if (hay.Contains("shaman") || hay.Contains("ravager")) return ("forsworn", 3, null, false);
            if (hay.Contains("pillager") || hay.Contains("looter")) return ("forsworn", 2, null, false);
            return ("forsworn", 1, null, false);
        }

        // Wildlife
        if (hay.Contains("sabrecat") || hay.Contains("sabre cat") || hay.Contains("sabre"))
        {
            if (hay.Contains("snow")) return ("wildlife", 4, 2, false);
            return ("wildlife", 3, 2, false);
        }
        if (hay.Contains("bear"))
        {
            if (hay.Contains("snow") || hay.Contains("cave")) return ("wildlife", 3, 2, false);
            return ("wildlife", 2, 2, false);
        }
        if (hay.Contains("wolf"))
        {
            if (hay.Contains("ice")) return ("wildlife", 2, null, false);
            return ("wildlife", 1, null, false);
        }
        if (hay.Contains("skeever")) return ("wildlife", 1, null, false);
        if (hay.Contains("mudcrab")) return ("wildlife", 1, null, false);
        if (hay.Contains("horker")) return ("wildlife", 2, 2, false);

        return null;
    }
}
