# Dungeon Catalog Generator (Mutagen)

Offline tool that reads Skyrim plugins and emits `dungeon-catalog.json` for crows-dungeons preset mode.

## Requirements

- .NET 8 SDK
- Mutagen.Bethesda.Skyrim 0.49.x
- Skyrim Special Edition `Data` folder (not needed on the game server)

## Usage

```bash
cd integration/crows-dungeons
npm run dungeon:catalog
```

Or:

```bash
dotnet run --project tools/dungeon-catalog/DungeonCatalog -- --data-path "C:/.../Data" --output integration/crows-dungeons/generated/dungeon-catalog.json
```

## Tests

```bash
dotnet test tools/dungeon-catalog/DungeonCatalog.Tests
```

## Notes

- `loadOrder` order = merge / winning override order. Regenerate after modlist changes.
- Output is a **deploy artifact**. Runtime only reads JSON.
- Anchors are collected from winning **ACHR** records (parent CELL), not from the winning CELL's Temporary/Persistent lists. `Update.esm` CELL overrides often ship empty placed lists and would otherwise drop master anchors (ex.: `HaltedStreamCamp01`).
