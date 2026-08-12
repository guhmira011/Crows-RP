/**
 * Lookup de mobs dinâmicos Crows a partir do tracking de encounters.
 * Não usa faixa 0xff… — só formIds presentes em SpawnedMonster.
 */
import type { Encounter, SpawnedMonster } from "./types";

export interface SpawnedMonsterContext {
  formId: number;
  monsterId: string;
  templateId: string;
  level: number;
  encounterId: string;
  zoneId: string;
  deathReported: boolean;
  /** Referência viva ao monstro no encounter (mutável). */
  monster: SpawnedMonster;
  encounter: Encounter;
}

export interface CrowsMonsterRegistry {
  get(formId: number): SpawnedMonsterContext | undefined;
  has(formId: number): boolean;
}

export function findCrowsMonsterInEncounters(
  encounters: Iterable<Encounter>,
  formId: number,
): SpawnedMonsterContext | undefined {
  const id = Number(formId);
  if (!id) return undefined;
  for (const enc of encounters) {
    if (enc.state === "DESPAWNED") continue;
    for (const monster of enc.monsters) {
      if (monster.formId === id) {
        return {
          formId: monster.formId,
          monsterId: monster.monsterId,
          templateId: monster.templateId,
          level: monster.level,
          encounterId: enc.encounterId,
          zoneId: enc.zoneId,
          deathReported: monster.deathReported === true,
          monster,
          encounter: enc,
        };
      }
    }
  }
  return undefined;
}

export function createEncounterMonsterRegistry(
  listEncounters: () => Iterable<Encounter>,
): CrowsMonsterRegistry {
  return {
    get(formId: number) {
      return findCrowsMonsterInEncounters(listEncounters(), formId);
    },
    has(formId: number) {
      return findCrowsMonsterInEncounters(listEncounters(), formId) != null;
    },
  };
}

export function isCrowsDynamicMonster(
  registry: CrowsMonsterRegistry,
  formId: number,
): boolean {
  return registry.has(Number(formId));
}

/** Interface fina para progresso de encounter (preparação EncounterObserver). */
export interface EncounterDeathObserver {
  onMonsterDeath(context: {
    formId: number;
    killerActorId: number;
    monsterId: string;
    templateId: string;
    encounterId: string;
    zoneId: string;
  }): void;
}
