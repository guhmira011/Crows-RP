# Monster Spawn Pipeline (PoC)

## Entrada

`PlayerEnteredZone` (ou `PlayerMovedInsideZone` sem encontro).

## Decisão

```text
1. Existe encontro ACTIVE/PENDING na zona dentro de groupingDistance?
   → associar jogador (não cria pack novo)
2. Senão, activeCount < maxEncounters?
   → criar encontro
3. Senão (limite)
   → associar ao encontro existente da zona
```

Com `maxEncounters: 1`, jogadores na mesma zona **nunca** geram packs duplicados (4+5+6).

## Criação

1. `SpawnPointSelector` escolhe ponto enabled, fora de cooldown, respeitando `minimumEncounterDistance`.
2. Encounter `CREATED` → `SPAWNING` → `ACTIVE`.
3. `EncounterSpawner`:
   - quantidade via `countDistribution` (Whiterun: 1–3)
   - tipo via `spawnTable` (Skeever 50 / Mudcrab 30 / Wolf 20)
   - nível: `baseLevel = max(níveis dos jogadores no encontro)` ± `levelVariance`, clamp em `levelRange`
4. Offset leve em torno do spawn point para não empilhar modelos.

## Despawn

```text
último jogador sai do retentionRadius
    → DESPAWN_PENDING (despawnSeconds, default 30)
jogador volta
    → cancela → ACTIVE
timer completa
    → remove monstros → DESPAWNED
    → cooldown respawnSeconds (180) no spawn point
```

## Estados

`CREATED` → `SPAWNING` → `ACTIVE` ⇄ `DESPAWN_PENDING` → `DESPAWNED`

## Logs

| Prefixo | Quando |
|---------|--------|
| `[CROWS_ENCOUNTER]` | create / join / leave |
| `[CROWS_SPAWN]` | roll + cada monstro |
| `[CROWS_DESPAWN]` | pending / cancel / finalize + aliveMs |

## Debug

`EncounterDebugService.execute(...)`:

- `spawn` / `despawn [id]`
- `list` / `list players` / `list zones` / `list monsters`
- `reset [id]` / `reset all`
