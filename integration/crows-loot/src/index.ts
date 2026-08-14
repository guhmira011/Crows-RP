import * as fs from "node:fs";
import * as path from "node:path";
import {
  CrowsMonsterRegistry,
  type CrowsMobMeta,
} from "./crows-monster-registry";
import { LootAuthorizationService } from "./loot-authorization.service";
import {
  DEFAULT_LOOT_POLICY,
  resolveLootPolicy,
  type LootPolicy,
} from "./loot-policy";
import { ReferenceOriginRegistry } from "./reference-origin-registry";
import {
  WorldLootGuard,
  type HudLike,
  type SkyMpLootApi,
} from "./world-loot-guard";

export {
  InteractionType,
  ReferenceOrigin,
  ITEM_RECORD_TYPES,
  isItemRecordType,
} from "./interaction-types";
export {
  classifyInteraction,
  isDynamicFormId,
} from "./interaction-classifier";
export type { ClassifyInput, ClassifyResult } from "./interaction-classifier";
export { LootAuthorizationService } from "./loot-authorization.service";
export type {
  AuthorizationContext,
  AuthorizationDecision,
} from "./loot-authorization.service";
export {
  DEFAULT_LOOT_POLICY,
  resolveLootPolicy,
} from "./loot-policy";
export type { LootPolicy } from "./loot-policy";
export { ReferenceOriginRegistry } from "./reference-origin-registry";
export {
  CrowsMonsterRegistry,
  CROWS_MOB_PROP,
} from "./crows-monster-registry";
export type { CrowsMobMeta } from "./crows-monster-registry";
export { WorldLootGuard } from "./world-loot-guard";
export type { DungeonLootAccessApi } from "./world-loot-guard";
export {
  CorpseLootOpener,
  LOOT_OPEN_CORPSE_PACKET,
  DEFAULT_CORPSE_LOOT_PROXY_BASE_ID,
  CROWS_CORPSE_PROXY_PROP,
} from "./corpse-loot-opener";

export interface AttachCrowsLootOptions {
  mp: SkyMpLootApi;
  configPath?: string;
  policy?: Partial<LootPolicy>;
  getHud?: () => HudLike | null | undefined;
  getDungeonLootAccess?: () =>
    | import("./world-loot-guard").DungeonLootAccessApi
    | null
    | undefined;
  inventoryBackend?: import("./world-loot-guard").InventoryBackendClient | null;
  resolveCharacterId?: (actorId: number) => string | undefined;
  log?: (message: string) => void;
  /** Se false, não instala hooks (útil em testes). Default true. */
  installHooks?: boolean;
}

export interface CrowsLootHandle {
  guard: WorldLootGuard;
  auth: LootAuthorizationService;
  policy: LootPolicy;
  registry: ReferenceOriginRegistry;
  crowsMonsters: CrowsMonsterRegistry;
  registerServerSpawned: (
    formId: number,
    meta?: { baseId?: number; note?: string },
  ) => void;
  registerCrowsMonster: (formId: number, meta: CrowsMobMeta) => void;
  stop: () => void;
}

function loadPolicyFile(configPath?: string): Partial<LootPolicy> {
  const candidates = [
    configPath,
    path.join(__dirname, "..", "..", "config", "loot-policy.json"),
    path.join(process.cwd(), "crows-loot", "config", "loot-policy.json"),
    "/work/crows-loot/config/loot-policy.json",
  ].filter(Boolean) as string[];

  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const raw = JSON.parse(fs.readFileSync(p, "utf8"));
        return raw && typeof raw === "object" ? raw : {};
      }
    } catch {
      // try next
    }
  }
  return {};
}

export function attachCrowsLoot(options: AttachCrowsLootOptions): CrowsLootHandle {
  const filePolicy = loadPolicyFile(options.configPath);
  const policy = resolveLootPolicy({
    ...DEFAULT_LOOT_POLICY,
    ...filePolicy,
    ...(options.policy || {}),
  });

  const log = options.log || ((m) => console.log(`[CROWS_LOOT] ${m}`));
  const auth = new LootAuthorizationService(policy);
  const registry = new ReferenceOriginRegistry(options.mp);
  const crowsMonsters = new CrowsMonsterRegistry(options.mp);
  const guard = new WorldLootGuard({
    mp: options.mp,
    auth,
    policy,
    registry,
    crowsMonsters,
    getHud: options.getHud,
    getDungeonLootAccess: options.getDungeonLootAccess,
    inventoryBackend: options.inventoryBackend,
    resolveCharacterId: options.resolveCharacterId,
    log,
  });

  if (options.installHooks !== false) {
    guard.start();
  }

  const handle: CrowsLootHandle = {
    guard,
    auth,
    policy,
    registry,
    crowsMonsters,
    registerServerSpawned: (formId, meta) =>
      guard.registerServerSpawned(formId, meta),
    registerCrowsMonster: (formId, meta) =>
      guard.registerCrowsMonster(formId, meta),
    stop: () => guard.stop(),
  };

  try {
    (globalThis as { __crowsLoot?: CrowsLootHandle }).__crowsLoot = handle;
  } catch {
    // ignore
  }

  log(
    `attached worldPickup=${policy.allowWorldPickup} container=${policy.allowContainerLoot} corpseDeprecated=${policy.allowCorpseLoot} crowsMonster=${policy.allowCrowsMonsterLoot} vanillaCorpse=${policy.allowVanillaCorpseLoot} harvest=${policy.allowHarvest} mining=${policy.allowMining} playerDrops=${policy.allowPlayerDrops}`,
  );

  return handle;
}

/** Helper de teste puro (sem hooks). */
export function createLootServices(policyOverrides?: Partial<LootPolicy>) {
  const policy = resolveLootPolicy({
    ...DEFAULT_LOOT_POLICY,
    ...(policyOverrides || {}),
  });
  const auth = new LootAuthorizationService(policy);
  return { policy, auth };
}
