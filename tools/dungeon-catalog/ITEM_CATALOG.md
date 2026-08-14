# Item Catalog Generator

Offline Mutagen scanner that discovers inventory-capable records from allowlisted Skyrim plugins and writes a versionable JSON catalog for the Crows-RP backend.

## Parser

**Mutagen.Bethesda.Skyrim 0.49.0** (same stack as dungeon/enemy catalogs). Identity uses `FormKey` → `Plugin:LOCALFORMID` (e.g. `Skyrim.esm:000139B9`). Winning overrides supply display metadata; canonical id stays on the origin FormKey.

## Commands

```bash
# Via backend CLI (preferred)
python -m app.cli generate-item-catalog --data-dir "C:\...\Skyrim Special Edition\Data" --validate
python -m app.cli validate-item-catalog
python -m app.cli seed-item-catalog --write-effective

# Direct Mutagen tool
dotnet run --project tools/dungeon-catalog/DungeonCatalog -c Release -- --mode item --data-dir "<Data>" --output backend/SkyrimRP-Backend/app/data/generated/item_catalog.generated.json
```

## Files

| File | Role |
|------|------|
| `app/data/item_catalog.plugins.json` | Explicit plugin allowlist |
| `app/data/generated/item_catalog.generated.json` | Scanner output (do not hand-edit) |
| `app/data/item_catalog.overrides.json` | Manual overrides (wins on merge) |
| `app/data/item_catalog.json` | Legacy curated list (fallback / soft-fill) |

`discovered` ≠ `enabled`. Policies disable non-playable/internal items; overrides can force either way.
