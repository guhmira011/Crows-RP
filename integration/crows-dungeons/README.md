# Global Dungeon System

Dungeon global compartilhada com dois modos:

| Mode | Objetivos | Layout |
|------|-----------|--------|
| `legacy` | ACHR vanilla em `actors[]` | runtime SkyMP |
| `preset` | mobs Crows via `mp.place` | **catálogo offline** (pose) |

## Artefato: dungeon catalog (offline)

Geração **não** roda no servidor. Requer Skyrim Data + .NET + Mutagen só na máquina de build.

```bash
cd integration/crows-dungeons
npm run dungeon:catalog
```

Saídas (artefato de deploy):

- `generated/dungeon-catalog.json`
- `generated/dungeon-catalog-summary.json`

**Mudou plugin / load order → regenerar o catálogo.**

Runtime: só lê o JSON. Sem Mutagen, sem .NET, sem `SKYRIM_DATA_PATH`. Catálogo ausente + `mode=preset` → dungeon `INVALID` (servidor não crasha).

## Fill-all (sem waves)

```text
CELL → anchorCount
  → roll difficulty (20/30/30/15/5) — independente de anchors
  → theme preset (pools por rank)
  → DungeonMobSelector → exatamente anchorCount mobs
  → shuffle anchors → 1 mob / anchor → spawn todos
  → onDeath / XP
  → todos mortos → DungeonRewardService → CLEARED
```

**Regra:** `mobCount = anchorCount`. Difficulty controla só rank/composição (força), não quantidade.

## Progressive spawn (piloto)

Modo `spawnMode: "progressive"` — mesma população (`targetMobCount = anchorCount`), mas materializa no máximo `maxActiveMobs` de cada vez, priorizando anchors próximos dos players na CELL.

Piloto atual: só `auto_swindlersden01` via `dungeonOverrides` em `config/dungeons/all_catalog_generic_skeever.json`.

```bash
npm run dungeon:progressive-simulate -- --anchors 29 --max-active 6
```

CLEAR exige: todos planned spawnados **e** todos mortos (`pending === 0`). Sem persistência cross-restart (runtime only).

### Recovery (void + host)

Em preset ACTIVE, o ticker:

1. **Void** — se o mob caiu (`z` drop / drift): desabilita o form antigo e respawna no anchor mais próximo dos players (mesmo planned slot; não conta como morte).
2. **Host stuck** — se players estão perto mas o mob **não** aparece em `actorNeighbors` (e sem `hoster` quando a prop existir): faz nudge de `locationalData` perto do player mais próximo para forçar re-subscription/host (SkyMP não expõe `setHoster` no gamemode).

Exemplos: `4 anchors + HARD → 4 mobs fortes`; `30 anchors + VERY_EASY → 30 mobs fracos`.

Reward V1: budget só por difficulty (não escala com mobCount).

## Themes / pools

Presets em `config/dungeons/presets/` usam `pools` por rank (1–5), não `groups` com count fixo.

Difficulty em `config/dungeons/difficulties.json` define `rankDistribution` + `eliteRatio` (ELITE = metadata).

CELL ≥2 anchors pode receber qualquer difficulty (themes com `maximumDifficulty` filtrados).

## Lifecycle (preset)

```text
ACTIVE → todos runMobs mortos
  → rewards (containers ainda locked) → CLEARED
  → delay + cell vazia → RESETTING
  → disable mobs → reset stashes → generation++
  → difficulty + theme + fill-all plan → spawn → ACTIVE
```

Warning configurável: `highMobCountWarning` (default 20) → log `dungeon_high_mob_count` (não bloqueia).

## Simulação

```bash
npm run dungeon:simulate -- --anchors 2,4,8,12,30 --runs 100000
npm run dungeon:capacity-report
```

## Legacy

```json
{
  "mode": "legacy",
  "actors": [{ "id": "e1", "reference": "HEX:skyrim.esm", "required": true }]
}
```

## Checklist in-game

1. CELL pequena (~4 anchors): limpar → todos mobs juntos → último → reward
2. CELL grande (~30): fill-all sem waves; observar CPU/sync
3. Containers liberam só após CLEAR + reward

## Auditoria reset / rewards

| Tópico | Achado |
|--------|--------|
| Presence | `onlinePlayers` + `worldOrCellDesc` vs `cell`. |
| CONT inventory | REPLACE no CLEAR; RESET restaura baseline. |
| Reward containers | stashes / baselines / spatial `neighbors` / Activate. |
| CLEAR sem CONT | `awaitingRewardContainers` até discovery. |
