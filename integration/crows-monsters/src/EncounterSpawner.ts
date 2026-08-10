import type { EncounterLogger } from "./logging";
import type { MonsterTemplateRegistry } from "./MonsterTemplateRegistry";
import { rollMonsterLoot } from "./LootTable";
import type {
  Clock,
  Encounter,
  RandomSource,
  SpawnedMonster,
  WorldAdapter,
  ZoneConfig,
} from "./types";
import {
  createMonsterId,
  offsetAround,
  pickWeighted,
} from "./util/helpers";

export class EncounterSpawner {
  constructor(
    private readonly templates: MonsterTemplateRegistry,
    private readonly world: WorldAdapter,
    private readonly clock: Clock,
    private readonly random: RandomSource,
    private readonly log: EncounterLogger,
  ) {}

  /** Rolls weighted count and spawns monsters for the encounter (capped by maxAlive). */
  spawnForEncounter(encounter: Encounter, zone: ZoneConfig, baseLevel: number): SpawnedMonster[] {
    encounter.state = "SPAWNING";
    const count = this.rollCount(zone);
    const capped = Math.min(count, zone.maxAlive);
    const variance = zone.levelVariance ?? 2;
    const spawned: SpawnedMonster[] = [];

    this.log.spawn(
      `encounter=${encounter.encounterId} zone=${zone.zoneId} spawnPoint=${encounter.spawnPointId} rolling count=${capped} baseLevel=${baseLevel}`,
    );

    for (let i = 0; i < capped; i++) {
      const entry = pickWeighted(zone.spawnTable, this.random);
      const template = this.templates.require(entry.templateId);
      const level = this.rollMonsterLevel(
        baseLevel,
        variance,
        zone.levelRange.min,
        zone.levelRange.max,
      );
      const position = offsetAround(encounter.center, i);

      const formId = this.world.spawnMonster({
        templateId: template.templateId,
        baseFormId: template.baseFormId,
        position,
        worldSpace: zone.worldSpace,
        level,
      });

      if (zone.loot && this.world.setMonsterInventory) {
        const lootEntries = rollMonsterLoot(zone.loot, this.random);
        this.world.setMonsterInventory(formId, lootEntries);
        this.log.spawn(
          `encounter=${encounter.encounterId} monster loot formId=0x${formId.toString(16)} stacks=${lootEntries.length} items=[${lootEntries
            .map((e) => `0x${e.baseId.toString(16)}x${e.count}`)
            .join(",")}]`,
        );
      }

      const monster: SpawnedMonster = {
        monsterId: createMonsterId(this.clock, this.random),
        formId,
        templateId: template.templateId,
        level,
        position,
      };
      spawned.push(monster);
      this.log.spawn(
        `encounter=${encounter.encounterId} monster=${monster.monsterId} template=${template.templateId} formId=0x${formId.toString(16)} level=${level}`,
      );
    }

    encounter.monsters = spawned;
    encounter.state = "ACTIVE";
    encounter.spawnTime = this.clock.now();
    encounter.lastActivityAt = this.clock.now();
    this.log.spawn(
      `encounter=${encounter.encounterId} active monsters=${spawned.length}`,
    );
    return spawned;
  }

  despawnMonsters(encounter: Encounter): void {
    for (const monster of encounter.monsters) {
      this.world.despawnMonster(monster.formId);
      this.log.despawn(
        `encounter=${encounter.encounterId} removed monster=${monster.monsterId} formId=0x${monster.formId.toString(16)}`,
      );
    }
    encounter.monsters = [];
  }

  rollCount(zone: ZoneConfig): number {
    const picked = pickWeighted(zone.countDistribution, this.random);
    return Math.max(1, Math.min(zone.maxAlive, picked.count));
  }

  rollMonsterLevel(
    baseLevel: number,
    variance: number,
    minLevel: number,
    maxLevel: number = Number.POSITIVE_INFINITY,
  ): number {
    const delta = Math.floor(this.random.next() * (variance * 2 + 1)) - variance;
    const rolled = Math.max(minLevel, baseLevel + delta);
    return Math.min(rolled, maxLevel);
  }
}
