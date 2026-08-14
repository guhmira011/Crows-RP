import * as fs from "node:fs";
import * as path from "node:path";
import { defaultCatalogPath, DungeonCatalog } from "./DungeonCatalog";
import {
  defaultPresetsDir,
  DungeonPresetRegistry,
} from "./DungeonPresetRegistry";
import { loadDungeonsFile, resolveConfigPath } from "./configLoader";
import {
  defaultDifficultiesPath,
  loadDifficultiesBundle,
  loadDifficultiesFile,
} from "./difficultyLoader";
import { MathRandom } from "./rng";
import type { RandomSource } from "./rng";
import type { DifficultyDef } from "./RandomPresetSelector";
import type { DungeonCombatApi } from "./catalogTypes";
import { DungeonDeathHook } from "./DungeonDeathHook";
import { GlobalDungeonManager } from "./GlobalDungeonManager";
import type {
  Clock,
  DungeonLootAccessApi,
  SkyMpDungeonApi,
} from "./types";
import { createHttpInventoryBackend } from "./inventoryBackend";
import { createHttpCombatBackend } from "./combatBackend";

export interface AttachCrowsDungeonsOptions {
  mp: SkyMpDungeonApi;
  configPath?: string;
  configRoot?: string;
  catalogPath?: string;
  presetsDir?: string;
  templatesPath?: string;
  clock?: Clock;
  log?: (message: string) => void;
  installHooks?: boolean;
  autoStartTicker?: boolean;
  stateDir?: string;
  combatApi?: DungeonCombatApi | null;
  resolveCharacterId?: (userId: number) => string | undefined;
  difficultiesPath?: string;
  difficulties?: DifficultyDef[];
  random?: RandomSource;
  rewardsDir?: string;
  inventoryBackend?: import("./inventoryBackend").InventoryBackendClient | null;
  apiBase?: string;
  serviceKey?: string;
}

export interface CrowsDungeonsHandle {
  manager: GlobalDungeonManager;
  lootAccess: DungeonLootAccessApi;
  stop: () => void;
}

function resolveTemplatesPath(
  explicit?: string,
  configRoot?: string,
): string | undefined {
  if (explicit) return explicit;
  const candidates = [
    configRoot
      ? path.join(configRoot, "..", "crows-monsters", "config", "monsters", "templates.json")
      : undefined,
    path.join(
      __dirname,
      "..",
      "..",
      "..",
      "crows-monsters",
      "config",
      "monsters",
      "templates.json",
    ),
    path.join(
      process.cwd(),
      "integration",
      "crows-monsters",
      "config",
      "monsters",
      "templates.json",
    ),
    "/work/crows-monsters/config/monsters/templates.json",
  ].filter(Boolean) as string[];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}

export function attachCrowsDungeons(
  options: AttachCrowsDungeonsOptions,
): CrowsDungeonsHandle {
  const log =
    options.log || ((m) => console.log(`[CROWS_DUNGEON] ${m}`));
  const configRoot = options.configRoot;
  const stateDir =
    options.stateDir ||
    (configRoot ? path.join(configRoot, "state") : undefined);

  const catalogPath =
    options.catalogPath || defaultCatalogPath(configRoot);
  const catalog = DungeonCatalog.tryLoad(catalogPath);

  const presets = new DungeonPresetRegistry();
  const presetsDir = options.presetsDir || defaultPresetsDir(configRoot);
  try {
    presets.loadPresetsDir(presetsDir);
  } catch (err) {
    log(
      JSON.stringify({
        event: "dungeon_presets_load_error",
        level: "WARN",
        error: String(err),
      }),
    );
  }

  const templatesPath = resolveTemplatesPath(
    options.templatesPath,
    configRoot,
  );
  if (templatesPath) {
    try {
      presets.loadTemplatesFile(templatesPath);
      log(
        JSON.stringify({
          event: "dungeon_templates_loaded",
          path: templatesPath,
        }),
      );
    } catch (err) {
      log(
        JSON.stringify({
          event: "dungeon_templates_load_error",
          level: "WARN",
          path: templatesPath,
          error: String(err),
        }),
      );
    }
  } else {
    log(
      JSON.stringify({
        event: "dungeon_templates_missing",
        level: "WARN",
        message: "preset dungeons need crows-monsters templates.json",
      }),
    );
  }

  const difficultiesBundle =
    options.difficulties != null
      ? { difficulties: options.difficulties, highMobCountWarning: 20 }
      : (() => {
          const p = options.difficultiesPath || defaultDifficultiesPath(configRoot);
          try {
            if (fs.existsSync(p)) {
              const bundle = loadDifficultiesBundle(p);
              log(
                JSON.stringify({
                  event: "dungeon_difficulties_loaded",
                  path: p,
                  count: bundle.difficulties.length,
                }),
              );
              return bundle;
            }
          } catch (err) {
            log(
              JSON.stringify({
                event: "dungeon_difficulties_load_error",
                level: "WARN",
                path: p,
                error: String(err),
              }),
            );
          }
          return { difficulties: [] as DifficultyDef[], highMobCountWarning: 20 };
        })();
  const difficulties = difficultiesBundle.difficulties;

  const apiBase = options.apiBase || process.env.SKYRPR_API_BASE || "";
  const serviceKey = options.serviceKey || process.env.SKYRPR_SERVICE_KEY || "";
  const inventoryBackend =
    options.inventoryBackend !== undefined
      ? options.inventoryBackend
      : apiBase && serviceKey
        ? createHttpInventoryBackend({
            apiBase,
            serviceKey,
            log,
          })
        : null;

  const combatApi =
    options.combatApi ??
    (apiBase && serviceKey
      ? createHttpCombatBackend({
          apiBase,
          serviceKey,
          log,
        })
      : null);
  log(
    JSON.stringify({
      event: "dungeon_combat_api",
      enabled: !!combatApi,
    }),
  );

  const manager = new GlobalDungeonManager({
    mp: options.mp,
    clock: options.clock,
    log,
    stateDir,
    catalog,
    presets,
    combatApi,
    resolveCharacterId: options.resolveCharacterId,
    difficulties,
    highMobCountWarning: difficultiesBundle.highMobCountWarning,
    random: options.random ?? new MathRandom(),
    rewardsDir:
      options.rewardsDir ||
      (configRoot ? path.join(configRoot, "config", "rewards") : undefined),
    inventoryBackend,
  });

  const configPath = resolveConfigPath(options.configPath, configRoot);
  if (!configPath) {
    log(
      JSON.stringify({
        event: "dungeon_config_missing",
        level: "WARN",
        message: "no dungeon config found — module idle",
      }),
    );
  } else {
    try {
      const file = loadDungeonsFile(configPath);
      if (file.dungeonOverrides) {
        manager.setDungeonOverrides(file.dungeonOverrides);
      }
      for (const dungeon of file.dungeons) {
        manager.registerDungeon(dungeon);
      }
      let autoRegistered = 0;
      if (file.autoPreset) {
        const result = manager.registerAutoPresets(file.autoPreset);
        autoRegistered = result.registered;
      }
      log(
        JSON.stringify({
          event: "dungeon_config_loaded",
          path: configPath,
          count: file.dungeons.length,
          autoRegistered,
        }),
      );
    } catch (err) {
      log(
        JSON.stringify({
          event: "dungeon_config_error",
          level: "ERROR",
          path: configPath,
          error: String(err),
        }),
      );
    }
  }

  const hook = new DungeonDeathHook(options.mp, manager);
  if (options.installHooks !== false) {
    hook.start();
  }
  if (options.autoStartTicker !== false) {
    manager.startTicker(1000);
  }

  const handle: CrowsDungeonsHandle = {
    manager,
    lootAccess: manager.getLootAccess(),
    stop: () => {
      manager.stopTicker();
      hook.stop();
    },
  };

  try {
    (globalThis as { __crowsDungeons?: CrowsDungeonsHandle }).__crowsDungeons =
      handle;
  } catch {
    // ignore
  }

  return handle;
}

export { GlobalDungeonManager, tryResetVanillaActor } from "./GlobalDungeonManager";
export {
  DungeonLootAccess,
  DungeonStashRegistry,
  MSG_ACTIVE,
  MSG_RESETTING,
  MSG_INVALID,
} from "./DungeonLootAccess";
export { DungeonContainerBaselineRegistry } from "./DungeonContainerBaselineRegistry";
export { DungeonDeathHook } from "./DungeonDeathHook";
export { createHttpInventoryBackend } from "./inventoryBackend";
export { createHttpCombatBackend } from "./combatBackend";
export {
  loadDungeonsFile,
  resolveConfigPath,
  defaultDungeonConfigPath,
  normalizeDungeon,
} from "./configLoader";
export { DungeonCatalog, defaultCatalogPath } from "./DungeonCatalog";
export {
  DungeonPresetRegistry,
  defaultPresetsDir,
} from "./DungeonPresetRegistry";
export { selectAnchorsForPreset } from "./AnchorSelection";
export { DungeonMobRegistry } from "./DungeonMobRegistry";
export { PendingVanillaSuppressionQueue } from "./PendingVanillaSuppression";
export { isWildernessDungeonCell } from "./dungeonCellFilter";
export {
  PresetDungeonSpawner,
  parseBaseFormId,
} from "./PresetDungeonSpawner";
export { normalizeFormDesc, canonicalFormDesc, isPlaceholderFormDesc } from "./formDesc";
export type {
  DungeonState,
  DungeonConfig,
  DungeonActorConfig,
  DungeonStashConfig,
  DungeonResetConfig,
  DungeonObjectiveActor,
  DungeonStashBinding,
  DungeonContainerBinding,
  GlobalDungeonRuntime,
  DungeonLootAccessApi,
  SkyMpDungeonApi,
  InventorySnapshot,
  ObjectiveSource,
  BaselineStatus,
  Clock,
  DungeonMode,
  AnchorSelectionConfig,
  DungeonRunMobState,
} from "./types";
export type {
  DungeonCatalogRoot,
  CatalogCell,
  CatalogAnchor,
  DungeonPreset,
  DungeonCombatApi,
} from "./catalogTypes";
export {
  RandomPresetSelector,
  getDungeonCapacity,
  classifyCapacity,
  resolveMinAnchors,
  DEFAULT_MIN_ANCHORS,
  DEFAULT_HIGH_MOB_COUNT_WARNING,
} from "./RandomPresetSelector";
export {
  selectMobsForAnchors,
  availableRanks,
  themeSupportsDifficulty,
  validateThemePresetPools,
  countByTemplate,
  countByRank,
} from "./DungeonMobSelector";
export { SeededRandom, MathRandom, shuffleCopy } from "./rng";
export {
  loadDifficultiesFile,
  loadDifficultiesBundle,
  loadRandomPresetsFromDir,
  defaultDifficultiesPath,
} from "./difficultyLoader";
export type {
  DifficultyDef,
  RandomDungeonPreset,
} from "./RandomPresetSelector";
export { DungeonRewardService, isDifficultyName } from "./rewards/index";
export {
  generateDungeonLoot,
  resolveLootItem,
} from "./rewards/LootGenerator";
export { distributeRewards, shuffleDeterministic } from "./rewards/RewardDistributor";
export {
  pickWeightedRarity,
  applyRarityCap,
  selectRarityForDifficulty,
  emptyRarityCounts,
} from "./rewards/RaritySelector";
export {
  loadRewardConfigBundle,
  tryLoadRewardConfigBundle,
  loadDifficultyRewardsFile,
  loadLootCatalogFile,
  loadLootPresetsFile,
  validateDifficultyRewardConfig,
  validateLootItem,
  defaultRewardsDir,
} from "./rewards/rewardConfigLoader";
export { deriveRewardSeed, parseLootBaseId, isValidLootBaseFormDesc } from "./rewards/formId";
export type {
  LootRarity,
  LootCategory,
  DifficultyName,
  DifficultyRewardConfig,
  DungeonLootItem,
  DungeonLootPreset,
  DungeonRewardContext,
  GeneratedDungeonReward,
  GeneratedLootItem,
  RewardConfigBundle,
  DungeonRewardContainer,
} from "./rewards/types";
export { DIFFICULTY_ID_TO_NAME, LOOT_RARITIES, RARITY_DOWNGRADE } from "./rewards/types";
