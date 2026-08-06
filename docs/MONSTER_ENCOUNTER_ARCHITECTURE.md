# Monster Encounter Architecture (PoC)

Sistema de encontros dinâmicos do Crows RP — **fase 1 / infraestrutura**.

## Princípios

- Todo o código vive em `integration/crows-monsters/`.
- **Não** altera `upstream/skymp`, patches do engine, nem scripts do Skyrim.
- Comportamento autoritativo no **gamemode** (Node / `mp`).
- Configuração externa em JSON — sem valores mágicos no código de regras.

## Módulos

| Módulo | Responsabilidade |
|--------|------------------|
| `ZoneRegistry` | Registra zonas; resolve posição → zoneId |
| `PlayerZoneTracker` | Polling ~2 Hz; eventos enter/leave/move |
| `MonsterEncounterService` | Facade / wiring / ciclo de vida |
| `EncounterManager` | Criação, agrupamento, estados |
| `EncounterSpawner` | Sorteio de quantidade/tipo/nível + spawn |
| `EncounterDespawnService` | Timer 30s + cancelamento |
| `SpawnPointSelector` | Peso, cooldown, distância mínima |
| `MonsterTemplateRegistry` | Wolf / Skeever / Mudcrab |
| `EncounterDebugService` | Comandos admin |

## Adapter de mundo

```text
WorldAdapter
├── SkyMpWorldAdapter   → mp.place + mp.set(pos) + destroyActor
└── InMemoryWorldAdapter → testes unitários
```

Spawn real no SkyMP:

1. `mp.place(baseFormId)` cria NPC_ em Tamriel.
2. `mp.set(formId, "pos", [...])` e `worldOrCellDesc`.
3. Despawn: `mp.destroyActor(formId)`.

## PoC atual

- Região: **Whiterun Plains**
- Zona: `whiterun_plains_01`
- `maxEncounters = 1`, `maxAlive = 6`
- Despawn: 30s após último jogador sair do `retentionRadius`
- Cooldown: 180s (`respawnSeconds`) no spawn point

## Fora de escopo

Loot, respawn inteligente, IA, chefes, eventos, missões, persistência, economia, patrulhas, elites, dragões, bandidos, NavMesh procedural.
