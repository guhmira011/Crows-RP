/**
 * @deprecated Fase 1 — substituído por MonsterObserver + CROWS_DEATH_MODE.
 * Mantém stubs/reexports para compatibilidade de imports antigos.
 */
export { findCrowsMonsterInEncounters, createEncounterMonsterRegistry } from "./crowsMonsterRegistry";
export type {
  SpawnedMonsterContext as CrowsMonsterLookup,
  CrowsMonsterRegistry,
} from "./crowsMonsterRegistry";

import type { Encounter, SpawnedMonster } from "./types";
import { findCrowsMonsterInEncounters as findCtx } from "./crowsMonsterRegistry";

/** @deprecated use SpawnedMonsterContext */
export type FindCrowsMonster = (
  formId: number,
) =>
  | {
      formId: number;
      monsterId: string;
      templateId: string;
      encounterId: string;
      zoneId: string;
      deathReported: boolean;
    }
  | undefined;

export function isNativeDeathDebugEnabled(): boolean {
  return false;
}

/** @deprecated */
export type NativeDeathDebugMp = {
  get?(formId: number, propertyName: string): unknown;
  onDeath?: ((actorId: number, killerId: number) => boolean | void) | null;
  onRespawn?: ((actorId: number) => boolean | void) | null;
};

/** @deprecated */
export type NativeDeathDebugOptions = {
  mp: NativeDeathDebugMp;
  findCrowsMonster: FindCrowsMonster;
  log?: (message: string) => void;
  now?: () => number;
};

/** @deprecated no-op stub — use MonsterObserver */
export class NativeDeathDebug {
  start(): void {}
  stop(): void {}
  isStarted(): boolean {
    return false;
  }
  onPollDeathDetected(): void {}
  handleDeathForTest(): void {}
  handleRespawnForTest(): void {}
  getDeathTimestamp(): undefined {
    return undefined;
  }
}

export function matchSpawnedMonster(
  encounters: Iterable<Encounter>,
  formId: number,
): { encounter: Encounter; monster: SpawnedMonster } | undefined {
  const ctx = findCtx(encounters, formId);
  if (!ctx) return undefined;
  return { encounter: ctx.encounter, monster: ctx.monster };
}
