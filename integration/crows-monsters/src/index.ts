import { MonsterEncounterService, type MonsterEncounterServiceOptions } from "./MonsterEncounterService";
import { SkyMpWorldAdapter, type SkyMpApi } from "./adapters/SkyMpWorldAdapter";
import { InMemoryWorldAdapter } from "./adapters/InMemoryWorldAdapter";

export { MonsterEncounterService } from "./MonsterEncounterService";
export type { MonsterEncounterServiceOptions } from "./MonsterEncounterService";
export { ZoneRegistry } from "./ZoneRegistry";
export { MonsterTemplateRegistry } from "./MonsterTemplateRegistry";
export { PlayerZoneTracker } from "./PlayerZoneTracker";
export { SpawnPointSelector } from "./SpawnPointSelector";
export { EncounterSpawner } from "./EncounterSpawner";
export { EncounterDespawnService } from "./EncounterDespawnService";
export { EncounterManager } from "./EncounterManager";
export { EncounterDebugService } from "./EncounterDebugService";
export { SkyMpWorldAdapter } from "./adapters/SkyMpWorldAdapter";
export type { SkyMpApi, SkyMpWorldAdapterOptions } from "./adapters/SkyMpWorldAdapter";
export { InMemoryWorldAdapter } from "./adapters/InMemoryWorldAdapter";
export { loadZoneConfig, loadMonsterTemplates, defaultConfigPaths } from "./configLoader";
export { rollMonsterLoot, validateLootConfig } from "./LootTable";
export { createEncounterLogger } from "./logging";
export { ManualClock, SeededRandom, SystemClock, MathRandom } from "./util/helpers";
export * from "./types";

export interface AttachCrowsMonstersOptions {
  mp: SkyMpApi;
  getPlayerLevel?: (userId: number) => number;
  zoneConfigPath?: string;
  templatesPath?: string;
  configRoot?: string;
  log?: (message: string) => void;
  autoStartTracker?: boolean;
}

/**
 * Bootstrap for gamemode.js:
 *   const { attachCrowsMonsters } = require(".../crows-monsters/dist/src/index.js");
 *   attachCrowsMonsters({ mp });
 */
export function attachCrowsMonsters(options: AttachCrowsMonstersOptions): MonsterEncounterService {
  const world = new SkyMpWorldAdapter({
    mp: options.mp,
    getPlayerLevel: options.getPlayerLevel,
    log: options.log,
  });
  return new MonsterEncounterService({
    world,
    zoneConfigPath: options.zoneConfigPath,
    templatesPath: options.templatesPath,
    configRoot: options.configRoot,
    log: options.log,
    autoStartTracker: options.autoStartTracker,
  });
}

/** Test/offline helper without SkyMP. */
export function createTestEncounterService(
  overrides: Partial<MonsterEncounterServiceOptions> & { world?: InMemoryWorldAdapter } = {},
): { service: MonsterEncounterService; world: InMemoryWorldAdapter } {
  const world = overrides.world ?? new InMemoryWorldAdapter();
  const service = new MonsterEncounterService({
    autoStartTracker: false,
    ...overrides,
    world,
  });
  return { service, world };
}
