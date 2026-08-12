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

### Summary (escolher CELL sem abrir JSON enorme)

```text
EmbershardMine01
  cell: b6be6:Skyrim.esm
  anchors: 6
```

Scaffold:

```bash
npm run dungeon:create -- EmbershardMine01 wildlife_easy
```

## Config preset

Piloto “todas as CELLs do catálogo cheias de skeever”:

`config/dungeons/all_catalog_generic_skeever.json` — `autoPreset` com `fillAllAnchors: true` (1 skeever por anchor; ignora `count` do preset) e `lazySpawn: true` (só spawna quando há player na CELL).

```json
{
  "dungeonId": "embershard_wildlife_easy",
  "mode": "preset",
  "cell": "b6be6:Skyrim.esm",
  "preset": "generic_skeever",
  "anchorSelection": { "mode": "catalog-order" },
  "blockAllContainersInCell": true,
  "stashes": [],
  "reset": { "delaySeconds": 120, "requireEmptyCell": true }
}
```

V1 de validação: preset `generic_skeever` = **6× skeever** (template em crows-monsters). CELL precisa de ≥6 anchors.

## Layout vs vanilla suppression

| Conceito | Fonte | Obrigatório? |
|----------|-------|--------------|
| Pose (pos/rot/cell) | catálogo | sim |
| Disable ACHR vanilla | `mp.set(isDisabled)` | best-effort |

Se o ACHR ainda não estiver attached → `pending` + log `dungeon_anchor_suppression_pending`. **Não** invalida a dungeon. Spawn usa a pose do catálogo.

Limitação: o NPC vanilla pode dar **pop-in breve** até a suppression resolver (tick quando há player na CELL).

Enquanto `mode=preset`, anchors vanilla **não** são reativados no reset.

## Lifecycle (preset)

```text
ACTIVE → todos mobs mortos → CLEARED → delay + cell vazia
  → RESETTING → disable mobs antigos → reset stashes → generation++
  → spawn novamente → ACTIVE
```

Cleanup usa `isDisabled=true` (não `destroyActor`).

## Legacy

```json
{
  "mode": "legacy",
  "actors": [{ "id": "e1", "reference": "HEX:skyrim.esm", "required": true }]
}
```

Coletar FormDescs legado: `mp.getDescFromId(formId)`.

Para voltar anchors vanilla após ter usado preset: documentar restore manual / CK — V1 não auto-reativa.

## Checklist in-game (preset)

1. `npm run dungeon:catalog` (se load order mudou)
2. Escolher CELL no summary
3. `dungeon:create` ou copiar `cell` + `preset`
4. Deploy com `generated/dungeon-catalog.json`
5. Entrar na dungeon
6. Mobs Crows nas poses; vanilla suppress quando attached
7. Matar todos → CLEARED → containers liberados
8. Sair → reset → nova generation

## Rollback

- `mode: "legacy"` na config, ou
- `"enabled": false`

## Auditoria reset / presence / inventory

| Tópico | Achado |
|--------|--------|
| Force-respawn vanilla | Sem API documentada (`mp.respawn` opcional). |
| Respawn nativo | `onDeath !== false` → ~25s. Hold = `false`. |
| Presence | `onlinePlayers` + `worldOrCellDesc` vs `cell`. |
| CONT inventory | `mp.get/set(id,"inventory")` deep clone. |
| Baseline | Stashes explícitos em `state/stash-baselines.json`. |
