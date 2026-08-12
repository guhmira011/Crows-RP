# Generated enemy catalog (Mutagen offline)

Do not edit by hand.

```bash
# from repo root
dotnet run --project tools/dungeon-catalog/DungeonCatalog -c Release -- --mode enemy \\
  --output integration/crows-monsters/generated/enemy-catalog.json

# promote curated SAFE Enc* into templates.json
cd integration/crows-monsters && node scripts/sync-safe-templates.js
```
