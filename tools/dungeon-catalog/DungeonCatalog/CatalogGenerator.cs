using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Mutagen.Bethesda;
using Mutagen.Bethesda.Plugins;
using Mutagen.Bethesda.Plugins.Binary.Parameters;
using Mutagen.Bethesda.Plugins.Order;
using Mutagen.Bethesda.Plugins.Records;
using Mutagen.Bethesda.Skyrim;

namespace DungeonCatalog;

public static class CatalogGenerator
{
    public static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    public static CatalogRoot Generate(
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

        var pluginMetas = new List<PluginMeta>();
        var disposables = new List<IDisposable>();
        try
        {
            var mods = new List<ISkyrimModGetter>();

            foreach (var pluginName in loadOrder)
            {
                var pluginPath = Path.Combine(dataPath, pluginName);
                if (!File.Exists(pluginPath))
                {
                    throw new FileNotFoundException($"Plugin missing in Data path: {pluginName}", pluginPath);
                }

                var info = new FileInfo(pluginPath);
                pluginMetas.Add(new PluginMeta
                {
                    Name = pluginName,
                    Size = info.Length,
                    LastWriteTimeUtc = info.LastWriteTimeUtc.ToString("O"),
                });

                var mod = SkyrimMod.CreateFromBinaryOverlay(
                    pluginPath,
                    SkyrimRelease.SkyrimSE,
                    BinaryReadParameters.Default);
                if (mod is IDisposable d) disposables.Add(d);
                mods.Add(mod);
            }

            var loadOrderObj = new LoadOrder<ISkyrimModGetter>(mods);
            var linkCache = loadOrderObj.ToImmutableLinkCache();

            var cellsByDesc = new Dictionary<string, CatalogCell>(StringComparer.Ordinal);
            var anchorSeen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            // Metadata from winning CELL (name/editorId). Do NOT read Temporary/Persistent
            // from the winning CELL alone: Update.esm (and similar) often override CELL with
            // empty placed lists, which would drop master ACHRs (e.g. HaltedStreamCamp01).
            foreach (var cellContext in loadOrderObj.PriorityOrder.Cell().WinningContextOverrides(linkCache))
            {
                var cell = cellContext.Record;
                if (!cell.Flags.HasFlag(Cell.Flag.IsInteriorCell)) continue;
                EnsureCatalogCell(cellsByDesc, cell);
            }

            // Anchors from winning ACHR records, keyed by parent CELL FormKey.
            foreach (var achrContext in loadOrderObj.PriorityOrder.PlacedNpc().WinningContextOverrides(linkCache))
            {
                if (!achrContext.TryGetParentSimpleContext<ICellGetter>(out var parentCtx))
                    continue;
                var cell = parentCtx.Record;
                if (!cell.Flags.HasFlag(Cell.Flag.IsInteriorCell)) continue;

                var catalogCell = EnsureCatalogCell(cellsByDesc, cell);
                TryAddAnchor(catalogCell, achrContext.Record, linkCache, anchorSeen);
            }

            // Deterministic sort
            var cells = cellsByDesc.Values
                .Select(c =>
                {
                    c.Anchors = c.Anchors
                        .OrderBy(a => a.ReferenceFormDesc, StringComparer.Ordinal)
                        .ToList();
                    return c;
                })
                .Where(c => c.Anchors.Count > 0)
                .OrderBy(c => c.CellFormDesc, StringComparer.Ordinal)
                .ToList();

            ValidateNoDuplicates(cells);

            return new CatalogRoot
            {
                Version = 1,
                GeneratedAt = (generatedAt ?? DateTimeOffset.UtcNow).UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ssZ"),
                LoadOrder = loadOrder.ToList(),
                Plugins = pluginMetas,
                Cells = cells,
            };
        }
        finally
        {
            foreach (var d in disposables)
            {
                try { d.Dispose(); } catch { /* ignore */ }
            }
        }
    }

    public static CatalogSummaryRoot ToSummary(CatalogRoot root)
    {
        var cells = root.Cells
            .Select(c => new CatalogSummaryCell
            {
                EditorId = c.EditorId,
                Name = c.Name,
                CellFormDesc = c.CellFormDesc,
                AnchorCount = c.Anchors.Count,
            })
            .OrderBy(c => c.EditorId ?? "", StringComparer.OrdinalIgnoreCase)
            .ThenBy(c => c.CellFormDesc, StringComparer.Ordinal)
            .ToList();

        return new CatalogSummaryRoot
        {
            Version = root.Version,
            GeneratedAt = root.GeneratedAt,
            CellCount = cells.Count,
            AnchorCount = cells.Sum(c => c.AnchorCount),
            Cells = cells,
        };
    }

    public static string FormatSummaryTable(CatalogSummaryRoot summary)
    {
        var sb = new StringBuilder();
        sb.AppendLine($"cells={summary.CellCount} anchors={summary.AnchorCount}");
        sb.AppendLine();
        foreach (var c in summary.Cells)
        {
            var title = !string.IsNullOrWhiteSpace(c.EditorId)
                ? c.EditorId
                : (c.Name ?? c.CellFormDesc);
            sb.AppendLine(title);
            sb.AppendLine($"  cell: {c.CellFormDesc}");
            sb.AppendLine($"  anchors: {c.AnchorCount}");
            if (!string.IsNullOrWhiteSpace(c.Name) && c.Name != title)
            {
                sb.AppendLine($"  name: {c.Name}");
            }
            sb.AppendLine();
        }
        return sb.ToString();
    }

    public static string Serialize(CatalogRoot root) =>
        JsonSerializer.Serialize(root, JsonOptions);

    public static string SerializeSummary(CatalogSummaryRoot summary) =>
        JsonSerializer.Serialize(summary, JsonOptions);

    private static CatalogCell EnsureCatalogCell(
        Dictionary<string, CatalogCell> cellsByDesc,
        ICellGetter cell)
    {
        var cellDesc = FormDescUtil.FromFormKey(cell.FormKey);
        if (cellsByDesc.TryGetValue(cellDesc, out var existing))
        {
            // Prefer non-empty editorId/name if a later pass has better metadata.
            if (string.IsNullOrWhiteSpace(existing.EditorId) && !string.IsNullOrWhiteSpace(cell.EditorID))
                existing.EditorId = cell.EditorID;
            if (string.IsNullOrWhiteSpace(existing.Name) && !string.IsNullOrWhiteSpace(cell.Name?.String))
                existing.Name = cell.Name?.String;
            return existing;
        }

        var created = new CatalogCell
        {
            CellFormDesc = cellDesc,
            EditorId = string.IsNullOrWhiteSpace(cell.EditorID) ? null : cell.EditorID,
            Name = cell.Name?.String,
            Interior = true,
            Anchors = new List<CatalogAnchor>(),
        };
        cellsByDesc[cellDesc] = created;
        return created;
    }

    private static void TryAddAnchor(
        CatalogCell catalogCell,
        IPlacedNpcGetter achr,
        Mutagen.Bethesda.Plugins.Cache.ILinkCache linkCache,
        HashSet<string> anchorSeen)
    {
        // Prefer typed MajorFlags; fall back to raw bit 0x800 (InitiallyDisabled).
        bool disabled = achr.MajorFlags.HasFlag(PlacedNpc.MajorFlag.InitiallyDisabled)
            || (achr.MajorRecordFlagsRaw & 0x800) != 0;
        bool startsDead = achr.MajorFlags.HasFlag(PlacedNpc.MajorFlag.StartsDead);

        if (disabled) return;
        if (startsDead) return;

        if (achr.Base.IsNull) return;
        var baseKey = achr.Base.FormKey;
        if (!linkCache.TryResolve<INpcGetter>(baseKey, out var npc)) return;

        var loc = achr.Placement;
        if (loc == null) return;

        float px = loc.Position.X;
        float py = loc.Position.Y;
        float pz = loc.Position.Z;
        float rx = loc.Rotation.X;
        float ry = loc.Rotation.Y;
        float rz = loc.Rotation.Z;

        if (float.IsNaN(px) || float.IsNaN(py) || float.IsNaN(pz) ||
            float.IsNaN(rx) || float.IsNaN(ry) || float.IsNaN(rz) ||
            float.IsInfinity(px) || float.IsInfinity(py) || float.IsInfinity(pz))
        {
            return;
        }

        var refDesc = FormDescUtil.FromFormKey(achr.FormKey);
        if (!anchorSeen.Add(FormDescUtil.Normalize(refDesc))) return;

        string? raceDesc = null;
        if (!npc.Race.IsNull)
        {
            raceDesc = FormDescUtil.FromFormKey(npc.Race.FormKey);
        }

        catalogCell.Anchors.Add(new CatalogAnchor
        {
            ReferenceFormDesc = refDesc,
            BaseFormDesc = FormDescUtil.FromFormKey(baseKey),
            Position = new Vec3 { X = px, Y = py, Z = pz },
            Rotation = new Vec3 { X = rx, Y = ry, Z = rz },
            InitiallyDisabled = disabled,
            StartsDead = startsDead,
            NpcEditorId = string.IsNullOrWhiteSpace(npc.EditorID) ? null : npc.EditorID,
            NpcName = npc.Name?.String,
            RaceFormDesc = raceDesc,
        });
    }

    private static void ValidateNoDuplicates(List<CatalogCell> cells)
    {
        var cellSeen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var anchorSeen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var cell in cells)
        {
            var cd = FormDescUtil.Normalize(cell.CellFormDesc);
            if (!cellSeen.Add(cd))
            {
                throw new InvalidOperationException($"Duplicate CELL FormDesc: {cell.CellFormDesc}");
            }

            foreach (var a in cell.Anchors)
            {
                var rd = FormDescUtil.Normalize(a.ReferenceFormDesc);
                if (!anchorSeen.Add(rd))
                {
                    throw new InvalidOperationException($"Duplicate ACHR FormDesc: {a.ReferenceFormDesc}");
                }
                if (string.IsNullOrWhiteSpace(a.BaseFormDesc))
                {
                    throw new InvalidOperationException($"Anchor missing baseFormDesc: {a.ReferenceFormDesc}");
                }
            }
        }
    }
}
