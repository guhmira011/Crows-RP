import * as fs from "node:fs";
import * as path from "node:path";
import { MonsterEncounterService, type MonsterEncounterServiceOptions } from "./MonsterEncounterService";
import { SkyMpWorldAdapter, type SkyMpApi } from "./adapters/SkyMpWorldAdapter";
import { InMemoryWorldAdapter } from "./adapters/InMemoryWorldAdapter";
import { createHttpCombatApi, createNullCombatApi, type CombatApiClient } from "./CombatApi";
import type { ResolveCharacterId } from "./EncounterManager";
export { VanillaNpcObserver } from "./vanilla/VanillaNpcObserver";
export type { TrackedVanillaNpc, SkyMpVanillaApi } from "./vanilla/VanillaNpcObserver";

export { MonsterEncounterService } from "./MonsterEncounterService";
export type { MonsterEncounterServiceOptions } from "./MonsterEncounterService";
export { ZoneRegistry } from "./ZoneRegistry";
export { MonsterTemplateRegistry } from "./MonsterTemplateRegistry";
export { PlayerZoneTracker } from "./PlayerZoneTracker";
export { SpawnPointSelector } from "./SpawnPointSelector";
export { EncounterSpawner, APPLY_ZONE_LOOT_ON_SPAWN } from "./EncounterSpawner";
export { EncounterDespawnService } from "./EncounterDespawnService";
export { EncounterManager } from "./EncounterManager";
export type { ResolveCharacterId, GetUserByActor } from "./EncounterManager";
export { EncounterDebugService } from "./EncounterDebugService";
export { SkyMpWorldAdapter } from "./adapters/SkyMpWorldAdapter";
export type { SkyMpApi, SkyMpWorldAdapterOptions } from "./adapters/SkyMpWorldAdapter";
export { InMemoryWorldAdapter } from "./adapters/InMemoryWorldAdapter";
export { loadZoneConfig, loadMonsterTemplates, defaultConfigPaths } from "./configLoader";
export { rollMonsterLoot, validateLootConfig } from "./LootTable";
export { createEncounterLogger } from "./logging";
export { createHttpCombatApi, createNullCombatApi } from "./CombatApi";
export type { CombatApiClient } from "./CombatApi";
export { ManualClock, SeededRandom, SystemClock, MathRandom } from "./util/helpers";
export { MonsterObserver } from "./MonsterObserver";
export type { MonsterObserverOptions, MonsterObserverMp, ActorKind } from "./MonsterObserver";
export {
  resolveCrowsDeathMode,
  deathModeUsesPoll,
  deathModeUsesNative,
} from "./deathMode";
export type { CrowsDeathMode } from "./deathMode";
export {
  findCrowsMonsterInEncounters,
  createEncounterMonsterRegistry,
  isCrowsDynamicMonster,
} from "./crowsMonsterRegistry";
export type {
  SpawnedMonsterContext,
  CrowsMonsterRegistry,
  EncounterDeathObserver,
} from "./crowsMonsterRegistry";
/** @deprecated Fase 1 stubs */
export {
  NativeDeathDebug,
  isNativeDeathDebugEnabled,
  matchSpawnedMonster,
} from "./nativeDeathDebug";
export type {
  NativeDeathDebugOptions,
  NativeDeathDebugMp,
  FindCrowsMonster,
} from "./nativeDeathDebug";
export type { SpawnedMonsterContext as CrowsMonsterLookup } from "./crowsMonsterRegistry";
export * from "./types";

export interface AttachCrowsMonstersOptions {
  mp: SkyMpApi;
  getPlayerLevel?: (userId: number) => number;
  zoneConfigPath?: string;
  templatesPath?: string;
  configRoot?: string;
  log?: (message: string) => void;
  autoStartTracker?: boolean;
  /** Base URL do SkyrimRP-Backend (ex. http://127.0.0.1:8080). */
  apiBase?: string;
  serviceKey?: string;
  combatApi?: CombatApiClient;
  resolveCharacterId?: ResolveCharacterId;
  enableVanillaNpcObserver?: boolean;
  vanillaAllowedCells?: string[];
  vanillaDiscoveryIntervalMs?: number;
  /** native | dual | poll — default env CROWS_DEATH_MODE */
  deathMode?: string;
}

function loadVanillaObserverConfig(configRoot?: string): {
  enabled: boolean;
  allowedCells?: string[];
  discoveryIntervalMs?: number;
} {
  const root = configRoot ?? path.resolve(__dirname, "..", "..");
  const file = path.join(root, "config", "vanilla", "observer.json");
  if (!fs.existsSync(file)) {
    return { enabled: false };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as {
      enabled?: boolean;
      allowedCells?: string[];
      discoveryIntervalMs?: number;
    };
    return {
      enabled: raw.enabled !== false,
      allowedCells: raw.allowedCells,
      discoveryIntervalMs: raw.discoveryIntervalMs,
    };
  } catch {
    return { enabled: false };
  }
}

/**
 * Bootstrap for gamemode.js:
 *   const { attachCrowsMonsters } = require(".../crows-monsters/dist/src/index.js");
 *   attachCrowsMonsters({ mp, apiBase, serviceKey, resolveCharacterId });
 */
export function attachCrowsMonsters(options: AttachCrowsMonstersOptions): MonsterEncounterService {
  const world = new SkyMpWorldAdapter({
    mp: options.mp,
    getPlayerLevel: options.getPlayerLevel,
    log: options.log,
  });

  const apiBase = options.apiBase || process.env.SKYRPR_API_BASE || "";
  const serviceKey = options.serviceKey || process.env.SKYRPR_SERVICE_KEY || "";
  let combatApi = options.combatApi;
  if (!combatApi && apiBase && serviceKey) {
    combatApi = createHttpCombatApi({
      apiBase,
      serviceKey,
      log: options.log,
    });
  }

  const vanillaCfg = loadVanillaObserverConfig(options.configRoot);

  return new MonsterEncounterService({
    world,
    zoneConfigPath: options.zoneConfigPath,
    templatesPath: options.templatesPath,
    configRoot: options.configRoot,
    log: options.log,
    autoStartTracker: options.autoStartTracker,
    combatApi,
    resolveCharacterId: options.resolveCharacterId,
    mp: options.mp,
    enableVanillaNpcObserver: options.enableVanillaNpcObserver ?? vanillaCfg.enabled,
    vanillaAllowedCells: options.vanillaAllowedCells ?? vanillaCfg.allowedCells,
    vanillaDiscoveryIntervalMs:
      options.vanillaDiscoveryIntervalMs ?? vanillaCfg.discoveryIntervalMs,
    deathMode: options.deathMode,
  });
}

/**
 * Test/offline helper without SkyMP.
 * Default deathMode=poll para preservar testes de encounterFlow legados;
 * passe deathMode:"native" + mp para testar MonsterObserver.
 */
export function createTestEncounterService(
  overrides: Partial<MonsterEncounterServiceOptions> & { world?: InMemoryWorldAdapter } = {},
): { service: MonsterEncounterService; world: InMemoryWorldAdapter } {
  const world = overrides.world ?? new InMemoryWorldAdapter();
  const service = new MonsterEncounterService({
    autoStartTracker: false,
    enableVanillaNpcObserver: false,
    deathMode: "poll",
    ...overrides,
    world,
    combatApi: overrides.combatApi ?? createNullCombatApi(),
  });
  return { service, world };
}
