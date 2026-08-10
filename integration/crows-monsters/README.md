# Crows Monsters — Monster Encounter System (PoC)

Infraestrutura base de encontros dinâmicos para o Crows RP.
**Não modifica** `upstream/skymp`.

## Escopo desta PoC

- 1 região: **Whiterun Plains**
- 1 zona: `whiterun_plains_01`
- Spawn table: Wolf / Skeever / Mudcrab
- Agrupamento de jogadores, despawn, cooldown
- Sem quests, IA, persistência ou economia (loot wildlife básico via inventário no cadáver)

## Estrutura

| Pasta | Função |
|-------|--------|
| `config/encounters/` | Configuração de zona (JSON) |
| `config/monsters/` | Templates de monstros |
| `src/` | Serviços do gamemode |
| `tests/` | Testes unitários |
| `gamemode/` | Bootstrap para `gamemode.js` |
| `docs/` (raiz do repo) | Arquitetura e guia local |

## Build / Test

```powershell
cd integration/crows-monsters
npm install
npm test
```

## Bootstrap gamemode

```js
const { attachCrowsMonsters } = require("./path/to/crows-monsters/dist/src/index.js");
const monsters = attachCrowsMonsters({ mp });
// Debug: monsters.debug.execute("list")
```

Ou via script:

```js
require(".../crows-monsters/gamemode/attach-crows-monsters.js")(mp);
```

## Docs

- `docs/MONSTER_ENCOUNTER_ARCHITECTURE.md`
- `docs/ZONE_SYSTEM.md`
- `docs/MONSTER_SPAWN_PIPELINE.md`
- `docs/LOCAL_ENCOUNTER_TEST.md`
