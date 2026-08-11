# SkyMP Native NPC Loading + Crows Vanilla XP

## Resumo

O Crows-RP **não** popula dungeons com `mp.place`.
NPCs de interior vêm do pipeline nativo do SkyMP quando `npcEnabled: true`.

```text
Skyrim.esm ACHR
  → AttachEspmRecord (npcEnabled + npcSettings)
  → MpActor (mesmo FormID da referência)
  → VanillaNpcObserver (discovery + onDeath/onRespawn)
  → CombatService
  → ExperienceService
```

## Configuração

`docker/skymp-server/server-settings.docker.json`:

```json
"npcEnabled": true,
"npcSettings": {
  "Skyrim.esm": { "spawnInInterior": true, "spawnInExterior": false },
  ...
}
```

- **Interiores**: NPCs vanilla carregam sob demanda (chunk/cell).
- **Exteriores**: bloqueados (mitiga o segfault histórico ligado a NPCs no Tamriel + hosters).

## Correções no fork SkyMP (`upstream/skymp`)

1. `PartOne::DestroyActor` — limpa `hosters` antes de destruir (segfault).
2. `ScampServer.cpp` — parse correto de `npcSettings.default` (não tratar `"default"` como ESM).

**Rebuild necessário** de `scam_native.node` para (2) ter efeito. Até lá, use só chaves ESM em `npcSettings` (sem `"default"`).

## XP

Tabela `combat_xp_rewards` (+ `base_form_desc`) e `combat_xp_reference_overrides`.

Prioridade: reference override → base form → template_id → **vanilla_default (25 XP)** → 0.

Qualquer NPC vanilla com FormDesc (bandido, vampiro, fauna, etc.) ganha pelo menos o default.
Seeds tipificados (draugr, forms observados em dungeon, fauna Crows) sobrescrevem o default.

## Observer

`integration/crows-monsters/src/vanilla/VanillaNpcObserver.ts`

- Discovery: `actorNeighbors` / `neighbors` dos players (~1 Hz)
- Morte: `mp.onDeath(actorId, killerId)` nativo
- Respawn: `mp.onRespawn` → `generation++` → novo `spawnId = vanilla:{ref}:g{N}`
