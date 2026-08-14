import * as fs from "node:fs";
import * as path from "node:path";
import { resolveAnchorsByReferences } from "./AnchorSelection";
import type { CatalogAnchor, DungeonCombatApi } from "./catalogTypes";
import { DungeonCatalog } from "./DungeonCatalog";
import { DungeonContainerBaselineRegistry } from "./DungeonContainerBaselineRegistry";
import { DungeonLootAccess } from "./DungeonLootAccess";
import { DungeonMobRegistry } from "./DungeonMobRegistry";
import {
  countByRank,
  countByTemplate,
  selectMobsForAnchors,
} from "./DungeonMobSelector";
import { DungeonPresetRegistry } from "./DungeonPresetRegistry";
import { canonicalFormDesc, isPlaceholderFormDesc, normalizeFormDesc } from "./formDesc";
import { PendingVanillaSuppressionQueue } from "./PendingVanillaSuppression";
import { isWildernessDungeonCell } from "./dungeonCellFilter";
import {
  parseBaseFormId,
  PresetDungeonSpawner,
} from "./PresetDungeonSpawner";
import {
  anyPlayerNearby,
  defaultMobRecoveryConfig,
  isVoidPosition,
  pickHostNudgePos,
  pickVoidRecoveryPos,
  type MobRecoveryConfig,
} from "./DungeonMobRecovery";
import {
  buildAnchorsByRef,
  countActiveAlivePlanned,
  defaultProgressiveSpawnConfig,
  progressiveClearReady,
  progressiveSummaryKey,
  selectProgressiveSpawnSlots,
} from "./ProgressiveSpawnScheduler";
import { dist3, parsePos, type Vec3 } from "./spatial/distance";
import type {
  Clock,
  DungeonConfig,
  DungeonMode,
  DungeonObjectiveActor,
  DungeonResetConfig,
  DungeonRunMobState,
  DungeonRunPlanState,
  DungeonStashBinding,
  AutoPresetConfig,
  GlobalDungeonRuntime,
  PlannedDungeonMob,
  ProgressiveSpawnConfig,
  SkyMpDungeonApi,
  SpawnMode,
} from "./types";
import { dungeonIdFromCell } from "./configLoader";
import type { DifficultyDef, RandomDungeonPreset } from "./RandomPresetSelector";
import {
  DEFAULT_HIGH_MOB_COUNT_WARNING,
  DEFAULT_MIN_ANCHORS,
  RandomPresetSelector,
  resolveMinAnchors,
} from "./RandomPresetSelector";
import type { RandomSource } from "./rng";
import { MathRandom, SeededRandom, shuffleCopy } from "./rng";
import { writeInventory } from "./inventoryClone";
import { deriveRewardSeed } from "./rewards/formId";
import { DungeonRewardService } from "./rewards/index";
import {
  tryLoadRewardConfigBundle,
} from "./rewards/rewardConfigLoader";
import type {
  DifficultyName,
  DungeonRewardContainer,
} from "./rewards/types";
import { DIFFICULTY_ID_TO_NAME } from "./rewards/types";

export type DungeonLogFn = (message: string) => void;

function resolveFormId(mp: SkyMpDungeonApi, reference: string): number | null {
  // SkyMP load-order match is case-sensitive on plugin filename — do not lowercase.
  const desc = canonicalFormDesc(reference);
  if (isPlaceholderFormDesc(desc)) return null;
  try {
    if (!mp.getIdFromDesc) return null;
    const id = Number(mp.getIdFromDesc(desc));
    if (!Number.isFinite(id) || id <= 0) return null;
    return id;
  } catch {
    return null;
  }
}

function isActorDead(mp: SkyMpDungeonApi, formId: number): boolean {
  try {
    return mp.get?.(formId, "isDead") === true;
  } catch {
    return false;
  }
}

function resolveReset(config: DungeonConfig): DungeonResetConfig {
  const delay =
    config.reset?.delaySeconds ??
    config.resetSeconds ??
    120;
  return {
    delaySeconds: delay > 0 ? delay : 120,
    requireEmptyCell: config.reset?.requireEmptyCell !== false,
  };
}

function resolveMode(config: DungeonConfig): DungeonMode {
  if (config.mode === "preset" || config.mode === "legacy") return config.mode;
  if ((config.actors || []).length > 0) return "legacy";
  if (config.preset || config.presetSelection?.mode === "random") return "preset";
  return "legacy";
}

/**
 * Attempts to revive a held vanilla ACHR after onDeath returned false.
 * Prefer mp.respawn if present; else best-effort mp.set(isDead, false) with verify.
 */
export function tryResetVanillaActor(
  mp: SkyMpDungeonApi,
  formId: number,
): { ok: boolean; method: string; error?: string } {
  try {
    if (typeof mp.respawn === "function") {
      mp.respawn(formId);
      if (!isActorDead(mp, formId)) {
        return { ok: true, method: "mp.respawn" };
      }
    }
  } catch {
    // fall through
  }

  try {
    if (!mp.set) {
      return { ok: false, method: "none", error: "mp.set unavailable" };
    }
    mp.set(formId, "isDead", false);
    if (isActorDead(mp, formId)) {
      return {
        ok: false,
        method: "set_isDead_false",
        error: "still_dead_after_set",
      };
    }
    return { ok: true, method: "set_isDead_false" };
  } catch (err) {
    return { ok: false, method: "set_isDead_false", error: String(err) };
  }
}

export interface GlobalDungeonManagerOptions {
  mp: SkyMpDungeonApi;
  clock?: Clock;
  log?: DungeonLogFn;
  stateDir?: string;
  catalog?: DungeonCatalog | null;
  presets?: DungeonPresetRegistry | null;
  combatApi?: DungeonCombatApi | null;
  /** userId → characterId (optional; XP skipped if absent). */
  resolveCharacterId?: (userId: number) => string | undefined;
  /** Difficulty catalog for random selection. */
  difficulties?: DifficultyDef[];
  /** Log warning when mobCount >= this (default 20). Does not block spawn. */
  highMobCountWarning?: number;
  /** Injectable RNG (defaults to MathRandom). */
  random?: RandomSource;
  /** Directory with difficulty-rewards.json / loot-catalog.json / loot-presets.json */
  rewardsDir?: string;
  /** Injected reward service (tests). */
  rewardService?: DungeonRewardService | null;
  inventoryBackend?: import("./inventoryBackend").InventoryBackendClient | null;
}

export class GlobalDungeonManager {
  readonly lootAccess: DungeonLootAccess;
  readonly baselines = new DungeonContainerBaselineRegistry();
  readonly mobRegistry = new DungeonMobRegistry();
  readonly pendingSuppression: PendingVanillaSuppressionQueue;

  private readonly runtimes = new Map<string, GlobalDungeonRuntime>();
  /** Legacy vanilla objective index only. */
  private readonly formToDungeon = new Map<number, string>();
  private readonly mp: SkyMpDungeonApi;
  private readonly clock: Clock;
  private readonly log: DungeonLogFn;
  private readonly stateDir?: string;
  private readonly catalog: DungeonCatalog | null;
  private readonly presets: DungeonPresetRegistry | null;
  private readonly combatApi: DungeonCombatApi | null;
  private readonly resolveCharacterId?: (userId: number) => string | undefined;
  private readonly difficulties: DifficultyDef[];
  private readonly highMobCountWarning: number;
  private readonly random: RandomSource;
  private readonly rewardService: DungeonRewardService | null;
  private readonly inventoryBackend: import("./inventoryBackend").InventoryBackendClient | null;
  private readonly spawner: PresetDungeonSpawner;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  /** Cached anchors per dungeon for respawn. */
  private readonly presetAnchors = new Map<string, CatalogAnchor[]>();
  private readonly presetTemplateSeq = new Map<string, string[]>();
  private readonly presetMobPlan = new Map<
    string,
    Array<{ templateId: string; tier?: "NORMAL" | "ELITE" | "BOSS" }>
  >();
  /** Fixed catalog anchors for the CELL (spawn slice; may exclude quest ACHRs). */
  private readonly presetCellAnchors = new Map<string, CatalogAnchor[]>();
  /** Full catalog anchors for vanilla ACHR suppression (includes excluded spawn refs). */
  private readonly presetVanillaAnchors = new Map<string, CatalogAnchor[]>();
  /** Whether the dungeon was registered with fillAllAnchors. */
  private readonly fillAllByDungeon = new Map<string, boolean>();
  private readonly spawnModeByDungeon = new Map<string, SpawnMode>();
  private readonly progressiveCfgByDungeon = new Map<
    string,
    ProgressiveSpawnConfig
  >();
  private readonly lazySpawnByDungeon = new Map<string, boolean>();
  private readonly excludeAnchorsByDungeon = new Map<string, Set<string>>();
  /** Throttle ghost audits per dungeon (ms since epoch). */
  private readonly lastGhostAuditAt = new Map<string, number>();
  private readonly lastMobRecoveryAt = new Map<string, number>();
  /** formId → host/void recovery tracking for ACTIVE run mobs. */
  private readonly mobRecoveryTrack = new Map<
    number,
    {
      dungeonId: string;
      expected: Vec3;
      voidRecoveries: number;
      lastSeenInNeighborsAt?: number;
      lastHostNudgeAt?: number;
      missingHostSince?: number;
    }
  >();
  private dungeonOverrides: NonNullable<
    import("./types").DungeonsFileConfig["dungeonOverrides"]
  > = {};
  private readonly recoveryByDungeon = new Map<string, MobRecoveryConfig>();

  constructor(options: GlobalDungeonManagerOptions) {
    this.mp = options.mp;
    this.clock = options.clock ?? { now: () => Date.now() };
    this.log = options.log ?? ((m) => console.log(`[CROWS_DUNGEON] ${m}`));
    this.stateDir = options.stateDir;
    this.catalog = options.catalog ?? null;
    this.presets = options.presets ?? null;
    this.combatApi = options.combatApi ?? null;
    this.resolveCharacterId = options.resolveCharacterId;
    this.difficulties = options.difficulties ?? [];
    this.highMobCountWarning =
      options.highMobCountWarning ?? DEFAULT_HIGH_MOB_COUNT_WARNING;
    this.random = options.random ?? new MathRandom();
    this.inventoryBackend = options.inventoryBackend ?? null;
    if (options.rewardService === null) {
      this.rewardService = null;
    } else if (options.rewardService) {
      this.rewardService = options.rewardService;
    } else if (options.rewardsDir) {
      const dir = options.rewardsDir;
      const loaded = tryLoadRewardConfigBundle(dir);
      if (loaded.ok) {
        this.rewardService = new DungeonRewardService(loaded.bundle);
        this.emit({
          event: "dungeon_rewards_config_loaded",
          path: dir,
          itemCount: loaded.bundle.catalog.items.length,
          difficulties: Object.keys(loaded.bundle.difficulties).length,
        });
      } else {
        this.rewardService = null;
        this.emit({
          event: "dungeon_rewards_config_missing",
          level: "WARN",
          path: dir,
          error: loaded.error,
        });
      }
    } else {
      // Tests / minimal embeds: no rewardsDir → no reward service (legacy clear).
      // Production attach() always passes rewardsDir.
      this.rewardService = null;
    }
    this.pendingSuppression = new PendingVanillaSuppressionQueue(
      this.mp,
      (p) => this.emit(p),
    );
    this.spawner = new PresetDungeonSpawner(this.mp, (p) => this.emit(p));
    this.lootAccess = new DungeonLootAccess(
      (id) => this.runtimes.get(id),
      (dungeonId, containerId, kind, state) =>
        this.onContainerDiscovered(dungeonId, containerId, kind, state),
    );
    this.loadPersistedBaselines();
    if (this.catalog) {
      this.emit({
        event: "dungeon_catalog_loaded",
        version: this.catalog.root.version,
        generatedAt: this.catalog.root.generatedAt,
        loadOrder: this.catalog.root.loadOrder,
        plugins: (this.catalog.root.plugins || []).map((p) => p.name),
        cellCount: this.catalog.root.cells.length,
      });
    } else {
      this.emit({
        event: "dungeon_catalog_missing",
        level: "WARN",
        message: "preset dungeons will be INVALID until catalog artifact is present",
      });
    }
  }

  getLootAccess() {
    return this.lootAccess;
  }

  getRuntime(dungeonId: string): GlobalDungeonRuntime | undefined {
    return this.runtimes.get(dungeonId);
  }

  /**
   * Ops: mark every current-generation runMob dead and run CLEAR/rewards.
   * Use when onDeath/isDead desync leaves the dungeon ACTIVE with chests locked.
   * Also cancels pendingSpawn so a restart+force-clear can unlock without re-filling.
   */
  forceClearPresetDungeon(
    dungeonId: string,
    reason = "admin_force_clear",
  ): { ok: boolean; markedDead: number; state?: string; error?: string } {
    const rt = this.runtimes.get(dungeonId);
    if (!rt) return { ok: false, markedDead: 0, error: "dungeon_not_found" };
    if (rt.mode !== "preset") {
      return { ok: false, markedDead: 0, error: "not_preset" };
    }
    if (rt.state !== "ACTIVE") {
      return {
        ok: false,
        markedDead: 0,
        state: rt.state,
        error: "not_active",
      };
    }

    if (rt.pendingSpawn) {
      rt.pendingSpawn = false;
      this.emit({
        event: "dungeon_force_clear_skip_spawn",
        level: "WARN",
        dungeonId: rt.dungeonId,
        generation: rt.generation,
        reason,
      });
    }

    let markedDead = 0;
    for (const mob of rt.runMobs) {
      if (mob.generation !== rt.generation || mob.dead) continue;
      mob.dead = true;
      rt.deathGeneration[mob.formId] = rt.generation;
      rt.aliveFormIds = rt.aliveFormIds.filter((id) => id !== mob.formId);
      markedDead += 1;
      this.emit({
        event: "dungeon_monster_death",
        dungeonId: rt.dungeonId,
        generation: rt.generation,
        formId: mob.formId,
        templateId: mob.templateId,
        mode: "preset",
        aliveRemaining: rt.aliveFormIds.length,
        reason,
      });
    }

    this.emit({
      event: "dungeon_force_clear",
      level: "WARN",
      dungeonId: rt.dungeonId,
      generation: rt.generation,
      reason,
      markedDead,
    });

    void this.finishClearWithRewards(rt, { allowEmptyMobs: true });
    return { ok: true, markedDead, state: rt.state };
  }

  /**
   * Ops: immediately re-plan the dungeon (new generation) without waiting
   * for reset delay / empty cell. Cleans current mobs; no reward if still ACTIVE.
   */
  forceResetPresetDungeon(
    dungeonId: string,
    reason = "admin_force_reset",
  ): {
    ok: boolean;
    generation?: number;
    state?: string;
    error?: string;
  } {
    const rt = this.runtimes.get(dungeonId);
    if (!rt) return { ok: false, error: "dungeon_not_found" };
    if (rt.mode !== "preset") return { ok: false, error: "not_preset" };
    if (rt.resettingStarted) {
      return { ok: false, state: rt.state, error: "already_resetting" };
    }

    const previousGeneration = rt.generation;
    rt.pendingSpawn = false;
    rt.awaitingRewardContainers = false;
    rt.resetAt = undefined;
    rt.clearedAt = undefined;

    // Disable current-generation actors without counting them as clear/rewards.
    const oldIds = rt.runMobs
      .filter((m) => m.generation === previousGeneration)
      .map((m) => m.formId);
    this.spawner.cleanupMobs(oldIds);
    this.mobRegistry.clearDungeon(rt.dungeonId, previousGeneration);
    for (const id of oldIds) {
      this.mobRecoveryTrack.delete(id);
    }

    this.emit({
      event: "dungeon_force_reset",
      level: "WARN",
      dungeonId: rt.dungeonId,
      generation: previousGeneration,
      reason,
      cleanedMobs: oldIds.length,
    });

    rt.state = "RESETTING";
    rt.resettingStarted = true;
    this.beginPresetReset(rt, previousGeneration);
    // beginPresetReset mutates state; re-read via Map to avoid TS narrowing.
    const after = this.runtimes.get(dungeonId)!;
    return {
      ok: after.state !== "INVALID",
      generation: after.generation,
      state: after.state,
      error: after.state === "INVALID" ? after.invalidReason : undefined,
    };
  }

  /**
   * True if this actor is a current-generation Crows dungeon run mob.
   * VanillaNpcObserver (if ever re-enabled) must skip Combat XP for these.
   */
  isDungeonRunMob(formId: number): boolean {
    const id = Number(formId);
    if (!Number.isFinite(id) || id <= 0) return false;
    const ctx = this.mobRegistry.get(id);
    if (!ctx) return false;
    const rt = this.runtimes.get(ctx.dungeonId);
    if (!rt || rt.mode !== "preset") return false;
    return ctx.generation === rt.generation;
  }

  /**
   * Disable a vanilla NPC discovered inside an ACTIVE/CLEARED preset dungeon cell.
   * Catalog anchors are suppressed at register; this catches leftovers / re-enabled ACHRs.
   * Also disables unexpected dynamic actors that are not current-generation runMobs.
   */
  suppressVanillaInDungeonCell(
    formId: number,
    cellDesc: string,
    referenceFormDesc?: string,
  ): boolean {
    const want = normalizeFormDesc(cellDesc);
    const id = Number(formId);
    if (!want || !Number.isFinite(id) || id <= 0) return false;

    for (const rt of this.runtimes.values()) {
      if (rt.mode !== "preset") continue;
      if (rt.state !== "ACTIVE" && rt.state !== "CLEARED") continue;
      if (normalizeFormDesc(rt.cellDesc || "") !== want) continue;

      // Expected Crows mob for this dungeon generation — never suppress.
      const expected = rt.runMobs.find(
        (m) => m.formId === id && m.generation === rt.generation,
      );
      if (expected) return false;
      if (this.mobRegistry.get(id)?.dungeonId === rt.dungeonId) {
        const ctx = this.mobRegistry.get(id)!;
        if (ctx.generation === rt.generation) return false;
      }

      // Players must never be disabled.
      if (this.isOnlinePlayerActor(id)) return false;

      const result = this.pendingSuppression.suppressFormId(
        rt.dungeonId,
        id,
        referenceFormDesc,
      );
      if (result.ok && (result.newly || result.changed)) {
        this.emit({
          event: "dungeon_ghost_suppressed",
          dungeonId: rt.dungeonId,
          generation: rt.generation,
          formId: id,
          reference: referenceFormDesc ?? null,
          cell: rt.cellDesc,
          kind: id >= 0xff000000 ? "dynamic_unexpected" : "vanilla_achr",
        });
      }
      return result.ok;
    }
    return false;
  }

  private isOnlinePlayerActor(formId: number): boolean {
    try {
      const online = (this.mp.get?.(0, "onlinePlayers") as number[]) || [];
      return online.map(Number).includes(Number(formId));
    } catch {
      return false;
    }
  }

  /**
   * Compare neighbors in the dungeon cell against expected runMobs + players.
   * Suppress (isDisabled) every actor that should not be there — vanilla ACHR
   * ghosts (e.g. dwarven spider left from pop-in) and stray dynamics.
   */
  private auditAndSuppressGhostActors(rt: GlobalDungeonRuntime): {
    scanned: number;
    expected: number;
    suppressed: number;
  } {
    if (!rt.cellDesc || !this.mp.get) {
      return { scanned: 0, expected: 0, suppressed: 0 };
    }
    const want = normalizeFormDesc(rt.cellDesc);
    if (!want) return { scanned: 0, expected: 0, suppressed: 0 };

    const expectedIds = new Set(
      rt.runMobs
        .filter((m) => m.generation === rt.generation)
        .map((m) => m.formId),
    );
    const playerIds = new Set<number>();
    let online: number[] = [];
    try {
      online = (this.mp.get(0, "onlinePlayers") as number[]) || [];
    } catch {
      return { scanned: 0, expected: expectedIds.size, suppressed: 0 };
    }

    const neighborActors = new Set<number>();
    for (const actorIdRaw of online) {
      const actorId = Number(actorIdRaw);
      if (!Number.isFinite(actorId) || actorId <= 0) continue;
      let playerCell = "";
      try {
        playerCell = normalizeFormDesc(
          String(this.mp.get(actorId, "worldOrCellDesc") || ""),
        );
      } catch {
        continue;
      }
      if (playerCell !== want) continue;
      playerIds.add(actorId);

      let neighbors: number[] = [];
      try {
        const raw =
          (this.mp.get(actorId, "actorNeighbors") as number[] | undefined) ??
          (this.mp.get(actorId, "neighbors") as number[] | undefined);
        if (Array.isArray(raw)) neighbors = raw.map(Number);
      } catch {
        continue;
      }
      for (const formId of neighbors) {
        if (!formId || formId === actorId) continue;
        if (!this.isLikelyActorForm(formId)) continue;
        // Only count actors that actually live in this dungeon CELL.
        // actorNeighbors can include exterior/world leftovers near the door.
        let formCell = "";
        try {
          formCell = normalizeFormDesc(
            String(this.mp.get(formId, "worldOrCellDesc") || ""),
          );
        } catch {
          formCell = "";
        }
        if (formCell && formCell !== want) continue;
        neighborActors.add(formId);
      }
    }

    // Always re-suppress every catalog ACHR for this CELL (incl. spawn-excluded).
    const allAnchors =
      this.presetVanillaAnchors.get(rt.dungeonId) ||
      this.presetCellAnchors.get(rt.dungeonId) ||
      [];
    for (const a of allAnchors) {
      this.pendingSuppression.trySuppress(rt.dungeonId, a.referenceFormDesc);
    }

    let suppressed = 0;
    const ghosts: Array<{ formId: number; kind: string }> = [];
    for (const formId of neighborActors) {
      if (expectedIds.has(formId)) continue;
      if (playerIds.has(formId)) continue;
      // Already tracked + disabled: leave alone (no enable→disable flicker).
      if (this.pendingSuppression.isSuppressedFormId(formId)) {
        try {
          if (this.mp.get?.(formId, "isDisabled") === true) continue;
        } catch {
          /* fall through and ensureDisabled */
        }
      }
      // Container / non-actor already filtered; suppress the rest.
      const kind = formId >= 0xff000000 ? "dynamic_unexpected" : "vanilla_achr";
      let refHint: string | undefined;
      try {
        refHint = this.mp.getDescFromId?.(formId);
      } catch {
        refHint = undefined;
      }
      const result = this.pendingSuppression.suppressFormId(
        rt.dungeonId,
        formId,
        refHint,
      );
      if (result.ok && (result.newly || result.changed)) {
        suppressed += 1;
        ghosts.push({ formId, kind });
        this.emit({
          event: "dungeon_ghost_suppressed",
          dungeonId: rt.dungeonId,
          generation: rt.generation,
          formId,
          reference: refHint ?? null,
          cell: rt.cellDesc,
          kind,
        });
      }
    }

    if (ghosts.length > 0) {
      this.emit({
        event: "dungeon_actor_audit",
        dungeonId: rt.dungeonId,
        generation: rt.generation,
        expectedMobs: expectedIds.size,
        scannedActors: neighborActors.size,
        players: playerIds.size,
        ghostsSuppressed: suppressed,
        ghostFormIds: ghosts.map((g) => g.formId),
      });
    }

    return {
      scanned: neighborActors.size,
      expected: expectedIds.size,
      suppressed,
    };
  }

  /** Prefer actorNeighbors; fall back to MpActor type / NPC_ / ACHR. */
  private isLikelyActorForm(formId: number): boolean {
    try {
      const t = String(this.mp.get?.(formId, "type") || "");
      if (t === "MpActor") return true;
      if (t === "MpObjectReference") {
        // Could be CONT — check ESPM
        const recordType = this.resolveEspmBaseType(formId);
        if (recordType === "CONT") return false;
        if (recordType === "NPC_" || recordType === "ACHR") return true;
        // Dynamic leftovers often lack ESPM — treat high formIds as actors
        // only when isDead is readable (actors expose it).
        try {
          const dead = this.mp.get?.(formId, "isDead");
          return typeof dead === "boolean";
        } catch {
          return formId >= 0xff000000;
        }
      }
    } catch {
      // fall through
    }
    const recordType = this.resolveEspmBaseType(formId);
    if (recordType === "CONT") return false;
    if (recordType === "NPC_" || recordType === "ACHR") return true;
    if (formId >= 0xff000000) {
      try {
        return typeof this.mp.get?.(formId, "isDead") === "boolean";
      } catch {
        return false;
      }
    }
    return false;
  }

  listRuntimes(): GlobalDungeonRuntime[] {
    return [...this.runtimes.values()];
  }

  /** True if required dungeon actor should hold native respawn (return false). */
  shouldHoldNativeRespawn(actorId: number): boolean {
    const formId = Number(actorId);

    // Preset dynamic mobs — always hold while registered for current/cleared gen.
    const mobCtx = this.mobRegistry.get(formId);
    if (mobCtx) {
      const rt = this.runtimes.get(mobCtx.dungeonId);
      if (!rt || rt.state === "INVALID") return false;
      if (!rt.holdNativeRespawn) return false;
      const mob = rt.runMobs.find((m) => m.formId === formId);
      if (!mob) return false;
      if (mob.generation !== rt.generation) return false;
      return rt.state === "ACTIVE" || rt.state === "CLEARED";
    }

    // Suppressed vanilla ACHRs in preset cells — never RespawnWithDelay while
    // the dungeon is live (killing a half-disabled bandit must not revive them).
    if (this.pendingSuppression.isSuppressedFormId(formId)) {
      for (const rt of this.runtimes.values()) {
        if (rt.mode !== "preset") continue;
        if (rt.state !== "ACTIVE" && rt.state !== "CLEARED") continue;
        if (!rt.holdNativeRespawn) continue;
        return true;
      }
    }

    // Legacy vanilla objectives
    const dungeonId = this.formToDungeon.get(formId);
    if (!dungeonId) return false;
    const rt = this.runtimes.get(dungeonId);
    if (!rt || rt.state === "INVALID") return false;
    if (rt.mode !== "legacy") return false;
    if (!rt.holdNativeRespawn) return false;
    if (!rt.requiredFormIds.includes(formId)) return false;
    return rt.state === "ACTIVE" || rt.state === "CLEARED";
  }

  isDungeonEmpty(dungeonId: string): boolean {
    const rt = this.runtimes.get(dungeonId);
    if (!rt?.cellDesc) return true;
    return this.countPlayersInCell(rt.cellDesc) === 0;
  }

  countPlayersInCell(cellDesc: string): number {
    const want = normalizeFormDesc(cellDesc);
    if (!want) return 0;
    let n = 0;
    try {
      const online = (this.mp.get?.(0, "onlinePlayers") as number[]) || [];
      for (const actorId of online) {
        try {
          const cell = normalizeFormDesc(
            String(this.mp.get?.(Number(actorId), "worldOrCellDesc") || ""),
          );
          if (cell === want) n += 1;
        } catch {
          // ignore
        }
      }
    } catch {
      return 0;
    }
    return n;
  }

  registerDungeon(config: DungeonConfig): GlobalDungeonRuntime {
    if (!config.enabled) {
      return this.failClosed(config.dungeonId, "disabled_in_config", [], []);
    }

    const mode = resolveMode(config);
    if (mode === "preset") {
      return this.registerPresetDungeon(config);
    }
    return this.registerLegacyDungeon(config);
  }

  /**
   * Register every catalog interior CELL with enough anchors under one preset.
   * Uses lazy spawn so boot does not place thousands of actors.
   */
  /** Apply per-dungeonId overrides from config (progressive pilot, etc.). */
  setDungeonOverrides(
    overrides:
      | import("./types").DungeonsFileConfig["dungeonOverrides"]
      | undefined,
  ): void {
    this.dungeonOverrides = overrides || {};
  }

  registerAutoPresets(auto: AutoPresetConfig): {
    registered: number;
    skipped: number;
  } {
    if (!auto.enabled) return { registered: 0, skipped: 0 };
    if (!this.catalog) {
      this.emit({
        event: "dungeon_auto_preset_skipped",
        level: "ERROR",
        reason: "catalog_missing",
      });
      return { registered: 0, skipped: 0 };
    }
    const minAnchors =
      auto.minAnchors ??
      (auto.presetSelection?.mode === "random"
        ? DEFAULT_MIN_ANCHORS
        : auto.fillAllAnchors !== false
          ? 1
          : 6);
    let registered = 0;
    let skipped = 0;
    const usedIds = new Set<string>([...this.runtimes.keys()]);

    for (const cell of this.catalog.root.cells) {
      const anchors = cell.anchors?.length ?? 0;
      if (anchors < minAnchors) {
        skipped += 1;
        continue;
      }
      // Skip city/settlement interiors (shops, inns, houses) — only wilderness dungeons.
      if (!isWildernessDungeonCell(cell.editorId)) {
        skipped += 1;
        continue;
      }
      let dungeonId = dungeonIdFromCell(cell.editorId, cell.cellFormDesc);
      if (usedIds.has(dungeonId)) {
        dungeonId = `${dungeonId}_${normalizeFormDesc(cell.cellFormDesc).replace(/[^a-z0-9]/g, "_")}`;
      }
      usedIds.add(dungeonId);

      const override = this.dungeonOverrides[dungeonId];
      const cfg: DungeonConfig = {
        dungeonId,
        enabled: override?.enabled !== false,
        mode: "preset",
        objective: { type: "CLEAR_ALL" },
        cell: cell.cellFormDesc,
        preset: auto.preset,
        presetSelection:
          auto.presetSelection?.mode === "random"
            ? { mode: "random" }
            : { mode: "fixed" },
        anchorSelection: { mode: "catalog-order" },
        blockAllContainersInCell: auto.blockAllContainersInCell !== false,
        holdNativeRespawn: auto.holdNativeRespawn !== false,
        reset: {
          delaySeconds: auto.reset?.delaySeconds ?? 120,
          requireEmptyCell: auto.reset?.requireEmptyCell !== false,
        },
        actors: [],
        stashes: [],
        lazySpawn:
          override?.lazySpawn !== undefined
            ? override.lazySpawn
            : auto.lazySpawn !== false,
        fillAllAnchors: true,
        spawnMode:
          override?.spawnMode ??
          (auto.spawnMode === "progressive" ? "progressive" : "fill_all"),
        progressiveSpawn:
          override?.progressiveSpawn ?? auto.progressiveSpawn,
        excludeAnchorRefs: override?.excludeAnchorRefs,
      };
      if (!cfg.enabled) {
        skipped += 1;
        continue;
      }
      const rt = this.registerDungeon(cfg);
      if (rt.state !== "INVALID") registered += 1;
      else skipped += 1;
    }

    this.emit({
      event: "dungeon_auto_preset_registered",
      preset: auto.preset ?? null,
      presetSelection: auto.presetSelection?.mode ?? "fixed",
      minAnchors,
      fillAllAnchors: true,
      registered,
      skipped,
      lazySpawn: auto.lazySpawn !== false,
    });
    return { registered, skipped };
  }

  startTicker(intervalMs = 1000): void {
    if (this.tickTimer) return;
    this.tickTimer = setInterval(() => this.tick(), intervalMs);
    if (typeof this.tickTimer === "object" && "unref" in this.tickTimer) {
      (this.tickTimer as NodeJS.Timeout).unref?.();
    }
  }

  stopTicker(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  tick(): void {
    // Lazy preset spawn + pending vanilla suppression when players are in cell.
    for (const rt of this.runtimes.values()) {
      if (rt.mode !== "preset") continue;
      if (rt.state === "INVALID") continue;
      if (!rt.cellDesc) continue;
      const players = this.countPlayersInCell(rt.cellDesc);
      if (players <= 0) continue;

      if (rt.pendingSpawn && rt.state === "ACTIVE") {
        this.ensurePresetSpawned(rt);
      }
      if (
        rt.state === "ACTIVE" &&
        rt.spawnMode === "progressive" &&
        !rt.pendingSpawn
      ) {
        this.evaluateProgressiveSpawn(rt);
        this.processProgressiveCorpseCleanup(rt);
      }
      if (rt.state === "ACTIVE" && !rt.pendingSpawn) {
        this.recoverPresetMobs(rt);
      }
      this.pendingSuppression.flushPending(rt.dungeonId);
      if (rt.state === "ACTIVE" || rt.state === "CLEARED") {
        this.pendingSuppression.reinforce(rt.dungeonId);
        // Validate actors in cell vs expected runMobs — disable vanilla/dynamic ghosts.
        const nowAudit = this.clock.now();
        const last = this.lastGhostAuditAt.get(rt.dungeonId) ?? 0;
        if (nowAudit - last >= 2000) {
          this.lastGhostAuditAt.set(rt.dungeonId, nowAudit);
          this.auditAndSuppressGhostActors(rt);
        }
      }
      // Spatial CONT discovery while ACTIVE — register/baseline as players explore.
      if (rt.state === "ACTIVE") {
        this.discoverNearbyContainersForDungeon(rt);
      }
    }

    // Reconcile missed onDeath even if the player briefly left the cell.
    for (const rt of this.runtimes.values()) {
      if (rt.mode !== "preset") continue;
      if (rt.state !== "ACTIVE") continue;
      this.reconcilePresetDeaths(rt);
      // Corpse cleanup even if players left (generation still ACTIVE).
      if (rt.spawnMode === "progressive") {
        this.processProgressiveCorpseCleanup(rt);
      }
    }

    // Legacy / any dungeon with blockAllContainersInCell + players.
    for (const rt of this.runtimes.values()) {
      if (rt.mode === "preset") continue;
      if (rt.state !== "ACTIVE") continue;
      if (!rt.cellDesc || !rt.blockAllContainersInCell) continue;
      if (this.countPlayersInCell(rt.cellDesc) <= 0) continue;
      this.discoverNearbyContainersForDungeon(rt);
    }

    const now = this.clock.now();

    for (const rt of this.runtimes.values()) {
      if (rt.state !== "CLEARED" || rt.resetAt == null) continue;
      if (now < rt.resetAt) continue;

      if (!rt.resetScheduledLogged) {
        rt.resetScheduledLogged = true;
        this.emit({
          event: "dungeon_reset_scheduled",
          dungeonId: rt.dungeonId,
          generation: rt.generation,
          resetAt: rt.resetAt,
        });
      }

      if (rt.reset.requireEmptyCell && !this.isDungeonEmpty(rt.dungeonId)) {
        if (!rt.waitingPlayersLogged) {
          rt.waitingPlayersLogged = true;
          this.emit({
            event: "dungeon_reset_waiting_players",
            dungeonId: rt.dungeonId,
            generation: rt.generation,
            playersInCell: this.countPlayersInCell(rt.cellDesc || ""),
          });
        }
        continue;
      }

      this.beginReset(rt);
    }
  }

  /** Spawn preset mobs if still pending (player entered cell). */
  private ensurePresetSpawned(rt: GlobalDungeonRuntime): void {
    if (!rt.pendingSpawn) return;
    if (rt.state !== "ACTIVE") return;

    // Suppress anchors first (best-effort), then place.
    const allCellAnchors = this.presetCellAnchors.get(rt.dungeonId) || [];
    for (const a of allCellAnchors) {
      this.pendingSuppression.trySuppress(rt.dungeonId, a.referenceFormDesc);
    }
    const anchors = this.presetAnchors.get(rt.dungeonId) || [];
    for (const a of anchors) {
      this.pendingSuppression.trySuppress(rt.dungeonId, a.referenceFormDesc);
    }

    if (rt.spawnMode === "progressive") {
      rt.pendingSpawn = false;
      this.evaluateProgressiveSpawn(rt, { force: true });
      this.emit({
        event: "dungeon_active",
        dungeonId: rt.dungeonId,
        generation: rt.generation,
        mode: "preset",
        spawnMode: "progressive",
        cell: rt.cellDesc,
        preset: rt.presetId,
        mobs: rt.runMobs.length,
        targetMobCount: rt.runPlan?.totalMobs ?? null,
        lazySpawn: true,
      });
      return;
    }

    const spawned = this.spawnPresetGeneration(rt);
    if (!spawned.ok) {
      rt.state = "INVALID";
      rt.invalidReason = spawned.reason;
      rt.pendingSpawn = false;
      this.emit({
        event: "dungeon_invalid",
        level: "ERROR",
        dungeonId: rt.dungeonId,
        reason: spawned.reason,
      });
      return;
    }
    rt.pendingSpawn = false;
    this.auditAndSuppressGhostActors(rt);
    this.emit({
      event: "dungeon_active",
      dungeonId: rt.dungeonId,
      generation: rt.generation,
      mode: "preset",
      spawnMode: "fill_all",
      cell: rt.cellDesc,
      preset: rt.presetId,
      mobs: rt.runMobs.length,
      lazySpawn: true,
    });
  }

  onActorDeath(actorId: number, killerId?: number): void {
    const formId = Number(actorId);

    // Preset dynamic mob path (O(1) registry)
    const mobCtx = this.mobRegistry.get(formId);
    if (mobCtx) {
      this.onPresetMobDeath(formId, mobCtx.dungeonId, Number(killerId || 0));
      return;
    }

    // Legacy vanilla
    const dungeonId = this.formToDungeon.get(formId);
    if (!dungeonId) return;
    const rt = this.runtimes.get(dungeonId);
    if (!rt || rt.mode !== "legacy" || rt.state !== "ACTIVE") return;
    if (!rt.requiredFormIds.includes(formId)) return;

    const gen = rt.generation;
    if (rt.deathGeneration[formId] === gen) return;
    rt.deathGeneration[formId] = gen;
    rt.aliveFormIds = rt.aliveFormIds.filter((id) => id !== formId);

    this.emit({
      event: "dungeon_monster_death",
      dungeonId: rt.dungeonId,
      generation: gen,
      formId,
      aliveRemaining: rt.aliveFormIds.length,
    });

    if (rt.aliveFormIds.length === 0) {
      this.clearDungeon(rt);
    }
  }

  onActorRespawn(actorId: number): void {
    const formId = Number(actorId);
    const dungeonId = this.formToDungeon.get(formId);
    if (!dungeonId) return;
    const rt = this.runtimes.get(dungeonId);
    if (!rt || rt.mode !== "legacy") return;

    if (rt.state === "CLEARED" || rt.state === "ACTIVE" || rt.state === "INVALID") {
      return;
    }

    if (rt.state === "RESETTING") {
      if (!rt.requiredFormIds.includes(formId)) return;
      if (!rt.aliveFormIds.includes(formId)) rt.aliveFormIds.push(formId);
      this.tryFinishLegacyReset(rt);
    }
  }

  // ---------------------------------------------------------------------------
  // Preset registration / spawn
  // ---------------------------------------------------------------------------

  private registerPresetDungeon(config: DungeonConfig): GlobalDungeonRuntime {
    const reset = resolveReset(config);
    const holdNativeRespawn = config.holdNativeRespawn !== false;
    const stashes = this.resolveStashes(config);

    if ((config.stashes || []).length > 0) {
      const unresolved = (config.stashes || [])
        .filter((s) => s.required !== false)
        .filter((s) => !stashes.find((x) => x.stashId === s.stashId))
        .map((s) => s.stashId || s.reference);
      if (unresolved.length) {
        return this.failClosed(
          config.dungeonId,
          `required_stashes_unresolved:${unresolved.join(",")}`,
          [],
          stashes,
          {
            cellDesc: canonicalFormDesc(config.cell),
            blockAll: config.blockAllContainersInCell === true,
            holdNativeRespawn,
            reset,
            mode: "preset",
          },
        );
      }
    }

    // Lookup cell by normalized key; keep catalog casing for SkyMP locationalData.
    const cellLookup = config.cell ? normalizeFormDesc(config.cell) : "";
    if (!cellLookup || isPlaceholderFormDesc(cellLookup)) {
      return this.failClosed(
        config.dungeonId,
        "preset_cell_missing",
        [],
        stashes,
        { cellDesc: undefined, blockAll: false, holdNativeRespawn, reset, mode: "preset" },
      );
    }
    if (!this.catalog) {
      return this.failClosed(
        config.dungeonId,
        "catalog_missing",
        [],
        stashes,
        {
          cellDesc: canonicalFormDesc(config.cell),
          blockAll: config.blockAllContainersInCell === true,
          holdNativeRespawn,
          reset,
          mode: "preset",
        },
      );
    }
    const catalogCell = this.catalog.getCellByFormDesc(cellLookup);
    if (!catalogCell) {
      return this.failClosed(
        config.dungeonId,
        `catalog_cell_not_found:${cellLookup}`,
        [],
        stashes,
        {
          cellDesc: canonicalFormDesc(config.cell),
          blockAll: config.blockAllContainersInCell === true,
          holdNativeRespawn,
          reset,
          mode: "preset",
        },
      );
    }
    const cellDesc = catalogCell.cellFormDesc; // preserve plugin casing
    const blockAll = config.blockAllContainersInCell === true && !!cellDesc;
    if (!this.presets) {
      return this.failClosed(
        config.dungeonId,
        "preset_missing",
        [],
        stashes,
        { cellDesc, blockAll, holdNativeRespawn, reset, mode: "preset" },
      );
    }

    const selectionMode =
      config.presetSelection?.mode === "random" ? "random" : "fixed";
    const catalogAnchors = catalogCell.anchors || [];
    if (catalogAnchors.length < 1) {
      return this.failClosed(
        config.dungeonId,
        "no_catalog_anchors",
        [],
        stashes,
        { cellDesc, blockAll, holdNativeRespawn, reset, mode: "preset" },
      );
    }

    const excludeSet = new Set(
      (config.excludeAnchorRefs || []).map((r) => normalizeFormDesc(r)),
    );
    this.excludeAnchorsByDungeon.set(config.dungeonId, excludeSet);
    const allAnchors =
      excludeSet.size > 0
        ? catalogAnchors.filter(
            (a) => !excludeSet.has(normalizeFormDesc(a.referenceFormDesc)),
          )
        : catalogAnchors;
    if (allAnchors.length < 1) {
      return this.failClosed(
        config.dungeonId,
        "no_spawn_anchors_after_exclude",
        [],
        stashes,
        { cellDesc, blockAll, holdNativeRespawn, reset, mode: "preset" },
      );
    }
    if (excludeSet.size > 0) {
      this.emit({
        event: "dungeon_anchors_excluded",
        dungeonId: config.dungeonId,
        excluded: excludeSet.size,
        spawnAnchors: allAnchors.length,
        catalogAnchors: catalogAnchors.length,
      });
    }

    const planned = this.planPresetGeneration({
      dungeonId: config.dungeonId,
      selectionMode,
      fixedPresetId: config.preset,
      allAnchors,
      fillAllAnchors: selectionMode === "random" || config.fillAllAnchors === true,
      lastPresetId: undefined,
      generation: 1,
    });
    if (!planned.ok) {
      return this.failClosed(
        config.dungeonId,
        planned.reason,
        [],
        stashes,
        { cellDesc, blockAll, holdNativeRespawn, reset, mode: "preset" },
      );
    }

    const {
      preset,
      selectedAnchors,
      plan,
      runPlan,
      difficulty,
      selectionSeed,
    } = planned;

    // Capture stash baselines
    for (const s of stashes) {
      try {
        this.baselines.captureIfNeeded(
          this.mp,
          config.dungeonId,
          s.referenceId,
          "stash",
        );
      } catch (err) {
        return this.failClosed(
          config.dungeonId,
          `stash_baseline_failed:${s.stashId}:${String(err)}`,
          [],
          stashes,
          { cellDesc, blockAll, holdNativeRespawn, reset, mode: "preset" },
        );
      }
    }
    this.persistStashBaselines();

    const lazy = config.lazySpawn === true;
    const fillAll = true;
    const spawnMode: SpawnMode =
      config.spawnMode === "progressive" ? "progressive" : "fill_all";
    const progressiveCfg =
      spawnMode === "progressive"
        ? defaultProgressiveSpawnConfig(config.progressiveSpawn)
        : undefined;

    this.presetCellAnchors.set(config.dungeonId, allAnchors);
    this.presetVanillaAnchors.set(config.dungeonId, catalogAnchors);
    this.fillAllByDungeon.set(config.dungeonId, fillAll);
    this.spawnModeByDungeon.set(config.dungeonId, spawnMode);
    this.lazySpawnByDungeon.set(config.dungeonId, lazy);
    if (progressiveCfg) {
      this.progressiveCfgByDungeon.set(config.dungeonId, progressiveCfg);
      this.recoveryByDungeon.set(
        config.dungeonId,
        defaultMobRecoveryConfig(progressiveCfg.recovery),
      );
    } else {
      this.recoveryByDungeon.set(
        config.dungeonId,
        defaultMobRecoveryConfig(config.progressiveSpawn?.recovery),
      );
    }
    this.presetAnchors.set(config.dungeonId, selectedAnchors);
    this.presetTemplateSeq.set(
      config.dungeonId,
      plan.map((p) => p.templateId),
    );
    this.presetMobPlan.set(config.dungeonId, plan);

    // Best-effort vanilla suppression at register (also re-tried on lazy spawn).
    // Suppress ALL catalog anchors for the CELL, not only the spawn slice.
    for (const a of catalogAnchors) {
      this.pendingSuppression.trySuppress(config.dungeonId, a.referenceFormDesc);
    }

    const now = this.clock.now();
    const rt: GlobalDungeonRuntime = {
      dungeonId: config.dungeonId,
      generation: 1,
      state: "ACTIVE",
      startedAt: now,
      cellDesc,
      blockAllContainersInCell: blockAll,
      holdNativeRespawn,
      reset,
      mode: "preset",
      presetId: preset.id,
      difficulty,
      selectionSeed,
      presetSelectionMode: selectionMode,
      selectedAnchorRefs: selectedAnchors.map((a) =>
        normalizeFormDesc(a.referenceFormDesc),
      ),
      runPlan,
      runMobs: [],
      closedGenerations: [],
      objectives: [],
      stashes,
      requiredFormIds: [],
      aliveFormIds: [],
      deathGeneration: {},
      pendingSpawn: lazy,
      spawnMode,
      progressive:
        spawnMode === "progressive" && progressiveCfg
          ? {
              config: progressiveCfg,
              planned: this.buildPlannedMobs(runPlan),
            }
          : undefined,
    };

    if (rt.progressive) {
      this.emit({
        event: "dungeon_progressive_plan",
        dungeonId: rt.dungeonId,
        generation: rt.generation,
        difficulty: rt.difficulty ?? null,
        presetId: rt.presetId,
        anchorCount: runPlan.anchorCount,
        targetMobCount: runPlan.totalMobs,
        maxActiveMobs: progressiveCfg!.maxActiveMobs,
      });
    }

    this.runtimes.set(config.dungeonId, rt);
    this.lootAccess.configureDungeon(config.dungeonId, {
      cellDesc,
      blockAllContainersInCell: blockAll,
      stashIds: stashes.map((s) => s.referenceId),
    });

    if (lazy) {
      this.emit({
        event: "dungeon_registered_lazy",
        dungeonId: config.dungeonId,
        cell: cellDesc,
        preset: preset.id,
        difficulty,
        anchors: selectedAnchors.length,
        fillAllAnchors: fillAll,
        spawnMode,
        blockAllContainersInCell: blockAll,
        presetSelection: selectionMode,
      });
      return rt;
    }

    if (spawnMode === "progressive") {
      this.evaluateProgressiveSpawn(rt, { force: true });
      if (rt.state === "INVALID") return rt;
      this.emit({
        event: "dungeon_active",
        dungeonId: config.dungeonId,
        generation: rt.generation,
        mode: "preset",
        spawnMode,
        cell: cellDesc,
        preset: preset.id,
        difficulty,
        mobs: rt.runMobs.length,
        targetMobCount: runPlan.totalMobs,
        fillAllAnchors: fillAll,
        blockAllContainersInCell: blockAll,
        requireEmptyCell: reset.requireEmptyCell,
        delaySeconds: reset.delaySeconds,
        presetSelection: selectionMode,
      });
      return rt;
    }

    const spawned = this.spawnPresetGeneration(rt);
    if (!spawned.ok) {
      rt.state = "INVALID";
      rt.invalidReason = spawned.reason;
      this.emit({
        event: "dungeon_invalid",
        level: "ERROR",
        dungeonId: config.dungeonId,
        reason: spawned.reason,
      });
      return rt;
    }

    this.emit({
      event: "dungeon_active",
      dungeonId: config.dungeonId,
      generation: rt.generation,
      mode: "preset",
      spawnMode: "fill_all",
      cell: cellDesc,
      preset: preset.id,
      difficulty,
      mobs: rt.runMobs.length,
      fillAllAnchors: fillAll,
      blockAllContainersInCell: blockAll,
      requireEmptyCell: reset.requireEmptyCell,
      delaySeconds: reset.delaySeconds,
      presetSelection: selectionMode,
    });

    return rt;
  }

  /**
   * Choose theme/preset + fill-all run plan (1 mob per catalog anchor).
   * Difficulty controls composition/rank; anchorCount controls quantity.
   */
  private planPresetGeneration(args: {
    dungeonId: string;
    selectionMode: "fixed" | "random";
    fixedPresetId?: string;
    allAnchors: CatalogAnchor[];
    fillAllAnchors: boolean;
    lastPresetId?: string;
    generation?: number;
  }):
    | {
        ok: true;
        preset: {
          id: string;
          groups?: Array<{
            templateId: string;
            count: number;
            tier?: "NORMAL" | "ELITE" | "BOSS";
          }>;
          pools?: import("./catalogTypes").DungeonThemePreset["pools"];
          theme?: string;
          weight?: number;
          maximumDifficulty?: 1 | 2 | 3 | 4 | 5;
          maxSameTemplateRatio?: number;
        };
        selectedAnchors: CatalogAnchor[];
        plan: Array<{
          templateId: string;
          tier?: "NORMAL" | "ELITE" | "BOSS";
          rank?: number;
        }>;
        runPlan: DungeonRunPlanState;
        difficulty?: 1 | 2 | 3 | 4 | 5;
        selectionSeed?: number;
      }
    | { ok: false; reason: string } {
    if (!this.presets) return { ok: false, reason: "presets_unavailable" };

    let presetId = args.fixedPresetId;
    let difficulty: 1 | 2 | 3 | 4 | 5 | undefined;
    let selectionSeed: number | undefined;

    if (args.selectionMode === "random") {
      const pool = this.presets.listRandomPresets() as RandomDungeonPreset[];
      if (!this.difficulties.length || !pool.length) {
        return { ok: false, reason: "no_eligible_presets:config" };
      }
      if (args.allAnchors.length < DEFAULT_MIN_ANCHORS) {
        return {
          ok: false,
          reason: `no_eligible_presets:anchorCount<${DEFAULT_MIN_ANCHORS}`,
        };
      }
      selectionSeed = Math.floor(this.random.next() * 0xffffffff) >>> 0;
      const selector = new RandomPresetSelector({
        presets: pool,
        difficulties: this.difficulties,
        random: new SeededRandom(selectionSeed),
        selectionSeed,
      });
      const picked = selector.select(args.allAnchors.length, args.lastPresetId);
      if (!picked.ok) {
        this.emit({
          event: "dungeon_no_eligible_presets",
          level: "ERROR",
          dungeonId: args.dungeonId,
          anchorCount: args.allAnchors.length,
          reason: picked.reason,
        });
        return { ok: false, reason: picked.reason };
      }
      presetId = picked.preset.id;
      difficulty = picked.difficulty;
    }

    if (!presetId) return { ok: false, reason: "preset_missing" };

    let preset;
    try {
      preset = this.presets.requirePreset(presetId);
    } catch {
      return { ok: false, reason: `preset_not_found:${presetId}` };
    }

    if (args.selectionMode === "random") {
      const minA = resolveMinAnchors(preset);
      if (args.allAnchors.length < minA) {
        return {
          ok: false,
          reason: `no_eligible_presets:minAnchors:${minA}`,
        };
      }
    }

    const missingTemplates = this.presets.validatePresetTemplates(preset);
    if (missingTemplates.length) {
      return {
        ok: false,
        reason: `templates_missing:${missingTemplates.join(",")}`,
      };
    }

    // Fill-all: every valid catalog anchor is used.
    const mobSeed =
      (selectionSeed != null
        ? (selectionSeed ^ ((args.generation ?? 1) * 0x9e3779b9)) >>> 0
        : Math.floor(this.random.next() * 0xffffffff) >>> 0) || 1;
    const rng = new SeededRandom(mobSeed);
    let selectedAnchors = shuffleCopy(args.allAnchors, rng);

    let plan: Array<{
      templateId: string;
      tier?: "NORMAL" | "ELITE" | "BOSS";
      rank?: number;
    }>;

    const hasPools = preset.pools && Object.keys(preset.pools).length > 0;
    if (hasPools) {
      if (difficulty == null) {
        difficulty = (preset.maximumDifficulty ?? 3) as 1 | 2 | 3 | 4 | 5;
      }
      const diffDef =
        this.resolveDifficultyDef(difficulty) ||
        this.difficulties.find((d) => d.id === 3) ||
        this.difficulties[0];
      if (!diffDef) {
        return { ok: false, reason: "difficulty_def_missing" };
      }
      try {
        plan = selectMobsForAnchors({
          preset: preset as RandomDungeonPreset,
          difficulty: diffDef,
          anchorCount: selectedAnchors.length,
          random: rng,
        });
      } catch (err) {
        return { ok: false, reason: `mob_select_failed:${String(err)}` };
      }
    } else if (args.fillAllAnchors || args.selectionMode === "random") {
      const ids = this.presets.expandFillAllAnchors(
        preset,
        selectedAnchors.length,
      );
      plan = ids.map((templateId) => ({ templateId }));
    } else {
      plan = this.presets.expandPresetPlan(preset);
      if (selectedAnchors.length < plan.length) {
        return {
          ok: false,
          reason: `insufficient_anchors:${selectedAnchors.length}<${plan.length}`,
        };
      }
      selectedAnchors = selectedAnchors.slice(0, plan.length);
    }

    if (plan.length !== selectedAnchors.length) {
      return {
        ok: false,
        reason: `mob_anchor_mismatch:${plan.length}!=${selectedAnchors.length}`,
      };
    }

    const runPlan: DungeonRunPlanState = {
      totalMobs: plan.length,
      anchorCount: selectedAnchors.length,
      mobs: plan.map((p, i) => ({
        templateId: p.templateId,
        tier: p.tier,
        rank: p.rank,
        anchorReference: normalizeFormDesc(
          selectedAnchors[i]!.referenceFormDesc,
        ),
        anchorSlot: i,
      })),
    };

    if (runPlan.totalMobs >= this.highMobCountWarning) {
      this.emit({
        event: "dungeon_high_mob_count",
        level: "WARN",
        dungeonId: args.dungeonId,
        generation: args.generation,
        anchorCount: runPlan.anchorCount,
        mobCount: runPlan.totalMobs,
        threshold: this.highMobCountWarning,
      });
    }

    if (args.selectionMode === "random") {
      this.emit({
        event: "dungeon_preset_selected",
        dungeonId: args.dungeonId,
        generation: args.generation,
        difficulty,
        presetId: preset.id,
        anchorCount: args.allAnchors.length,
        mobCount: runPlan.totalMobs,
        selectionSeed,
        lastPresetId: args.lastPresetId ?? null,
      });
      this.emit({
        event: "dungeon_composition_debug",
        level: "DEBUG",
        dungeonId: args.dungeonId,
        generation: args.generation,
        presetId: preset.id,
        templateCounts: countByTemplate(plan),
        rankCounts: countByRank(plan),
      });
    }

    return {
      ok: true,
      preset,
      selectedAnchors,
      plan,
      runPlan,
      difficulty,
      selectionSeed,
    };
  }

  private resolveDifficultyDef(
    difficulty?: 1 | 2 | 3 | 4 | 5,
  ): DifficultyDef | undefined {
    if (difficulty == null) return undefined;
    return this.difficulties.find((d) => d.id === difficulty);
  }

  private buildPlannedMobs(runPlan: DungeonRunPlanState): PlannedDungeonMob[] {
    return runPlan.mobs.map((m, i) => ({
      slot: m.anchorSlot ?? i,
      templateId: m.templateId,
      tier: m.tier,
      rank: m.rank,
      anchorReference: normalizeFormDesc(m.anchorReference),
      status: "PENDING" as const,
      spawnRetries: 0,
    }));
  }

  private listPlayerPositionsInCell(cellDesc: string): Vec3[] {
    const want = normalizeFormDesc(cellDesc);
    if (!want) return [];
    const out: Vec3[] = [];
    try {
      const online = (this.mp.get?.(0, "onlinePlayers") as number[]) || [];
      for (const actorId of online) {
        try {
          const cell = normalizeFormDesc(
            String(this.mp.get?.(Number(actorId), "worldOrCellDesc") || ""),
          );
          if (cell !== want) continue;
          const loc = this.mp.get?.(Number(actorId), "locationalData");
          const pos = parsePos(loc);
          if (pos) out.push(pos);
        } catch {
          /* ignore */
        }
      }
    } catch {
      return out;
    }
    return out;
  }

  private listPlayersInCellDetailed(cellDesc: string): Array<{
    actorId: number;
    pos: Vec3;
  }> {
    const want = normalizeFormDesc(cellDesc);
    if (!want) return [];
    const out: Array<{ actorId: number; pos: Vec3 }> = [];
    try {
      const online = (this.mp.get?.(0, "onlinePlayers") as number[]) || [];
      for (const actorId of online) {
        try {
          const id = Number(actorId);
          const cell = normalizeFormDesc(
            String(this.mp.get?.(id, "worldOrCellDesc") || ""),
          );
          if (cell !== want) continue;
          const loc = this.mp.get?.(id, "locationalData");
          const pos = parsePos(loc);
          if (pos) out.push({ actorId: id, pos });
        } catch {
          /* ignore */
        }
      }
    } catch {
      return out;
    }
    return out;
  }

  private readActorPos(formId: number): Vec3 | null {
    try {
      const loc = this.mp.get?.(formId, "locationalData");
      const fromLoc = parsePos(loc);
      if (fromLoc) return fromLoc;
    } catch {
      /* ignore */
    }
    try {
      const pos = this.mp.get?.(formId, "pos");
      if (Array.isArray(pos) && pos.length >= 3) {
        const x = Number(pos[0]);
        const y = Number(pos[1]);
        const z = Number(pos[2]);
        if ([x, y, z].every((n) => Number.isFinite(n))) return { x, y, z };
      }
    } catch {
      /* ignore */
    }
    return null;
  }

  private readHosterId(formId: number): number | null {
    try {
      const h = this.mp.get?.(formId, "hoster");
      if (typeof h === "number" && Number.isFinite(h) && h > 0) return h;
      if (typeof h === "string" && h.trim()) {
        const n = Number(h);
        if (Number.isFinite(n) && n > 0) return n;
      }
    } catch {
      /* property may not exist */
    }
    return null;
  }

  private mobSeenByAnyPlayerNeighbors(
    formId: number,
    players: Array<{ actorId: number }>,
  ): boolean {
    for (const p of players) {
      try {
        const neigh =
          (this.mp.get?.(p.actorId, "actorNeighbors") as number[] | undefined) ??
          [];
        if (neigh.some((n) => Number(n) === formId)) return true;
      } catch {
        /* ignore */
      }
    }
    return false;
  }

  private expectedPosForMob(
    rt: GlobalDungeonRuntime,
    mob: DungeonRunMobState,
  ): Vec3 | null {
    const anchors = this.presetCellAnchors.get(rt.dungeonId) || [];
    const hit = anchors.find(
      (a) =>
        normalizeFormDesc(a.referenceFormDesc) ===
        normalizeFormDesc(mob.anchorReference),
    );
    if (hit) {
      return {
        x: hit.position.x,
        y: hit.position.y,
        z: hit.position.z,
      };
    }
    return null;
  }

  private resolveRecoveryConfig(rt: GlobalDungeonRuntime): MobRecoveryConfig {
    return (
      this.recoveryByDungeon.get(rt.dungeonId) ||
      defaultMobRecoveryConfig(rt.progressive?.config.recovery)
    );
  }

  /**
   * Void → disable fallen actor + respawn at nearest in-cell anchor to players.
   * Host stuck → nudge locationalData near nearest player (SkyMP has no setHoster).
   */
  private recoverPresetMobs(rt: GlobalDungeonRuntime): void {
    if (rt.state !== "ACTIVE" || rt.mode !== "preset") return;
    if (rt.pendingSpawn) return;
    if (!rt.cellDesc || !this.presets) return;

    const cfg = this.resolveRecoveryConfig(rt);
    if (!cfg.enabled) return;

    const now = this.clock.now();
    const last = this.lastMobRecoveryAt.get(rt.dungeonId) ?? 0;
    if (now - last < cfg.checkMs) return;
    this.lastMobRecoveryAt.set(rt.dungeonId, now);

    const players = this.listPlayersInCellDetailed(rt.cellDesc);
    if (!players.length) return;
    const playerPositions = players.map((p) => p.pos);
    const allAnchors = this.presetCellAnchors.get(rt.dungeonId) || [];
    const anchorPositions = allAnchors.map((a) => ({
      x: a.position.x,
      y: a.position.y,
      z: a.position.z,
    }));

    const alive = rt.runMobs.filter(
      (m) => m.generation === rt.generation && !m.dead,
    );

    for (const mob of alive) {
      const expected =
        this.expectedPosForMob(rt, mob) ||
        this.mobRecoveryTrack.get(mob.formId)?.expected;
      if (!expected) continue;

      let track = this.mobRecoveryTrack.get(mob.formId);
      if (!track || track.dungeonId !== rt.dungeonId) {
        track = {
          dungeonId: rt.dungeonId,
          expected,
          voidRecoveries: 0,
        };
        this.mobRecoveryTrack.set(mob.formId, track);
      }

      const actual = this.readActorPos(mob.formId);
      if (!actual) continue;

      // --- VOID recovery ---
      if (
        isVoidPosition({ actual, expected, config: cfg }) &&
        track.voidRecoveries < cfg.maxVoidRecoveries
      ) {
        const recovered = this.respawnMobFromVoid(rt, mob, {
          expected,
          players: playerPositions,
          anchors: anchorPositions,
          track,
        });
        if (recovered) continue;
      }

      // --- HOST / subscription recovery ---
      const hoster = this.readHosterId(mob.formId);
      const nearby = anyPlayerNearby(
        actual,
        playerPositions,
        cfg.hostNearbyDistance,
      );
      if (!nearby) {
        track.missingHostSince = undefined;
        continue;
      }

      const seen = this.mobSeenByAnyPlayerNeighbors(mob.formId, players);
      if (hoster || seen) {
        track.lastSeenInNeighborsAt = now;
        track.missingHostSince = undefined;
        continue;
      }

      if (track.missingHostSince == null) {
        track.missingHostSince = now;
        this.emit({
          event: "dungeon_mob_host_missing",
          level: "WARN",
          dungeonId: rt.dungeonId,
          generation: rt.generation,
          formId: mob.formId,
          templateId: mob.templateId,
          hoster: hoster,
        });
      }

      if (now - (track.missingHostSince || now) < cfg.hostMissingMs) continue;
      if (
        track.lastHostNudgeAt != null &&
        now - track.lastHostNudgeAt < cfg.hostNudgeCooldownMs
      ) {
        continue;
      }

      const nudge = pickHostNudgePos({
        current: actual,
        players: playerPositions,
        floorZ: expected.z,
      });
      try {
        this.mp.set?.(mob.formId, "locationalData", {
          cellOrWorldDesc: rt.cellDesc,
          pos: [nudge.x, nudge.y, nudge.z],
          rot: [0, 0, 0],
        });
        track.lastHostNudgeAt = now;
        track.missingHostSince = now; // require another miss window before next
        // Prefer nearest player as intended host target (logged; engine assigns on stream).
        const nearestPlayer = players.reduce((best, p) =>
          dist3(p.pos, nudge) < dist3(best.pos, nudge) ? p : best,
        );
        this.emit({
          event: "dungeon_mob_host_reassign",
          level: "WARN",
          dungeonId: rt.dungeonId,
          generation: rt.generation,
          formId: mob.formId,
          templateId: mob.templateId,
          targetPlayerActorId: nearestPlayer.actorId,
          nudgePos: [nudge.x, nudge.y, nudge.z],
          reason: "missing_from_actorNeighbors",
        });
      } catch (err) {
        this.emit({
          event: "dungeon_mob_host_reassign_failed",
          level: "ERROR",
          dungeonId: rt.dungeonId,
          formId: mob.formId,
          error: String(err),
        });
      }
    }
  }

  private respawnMobFromVoid(
    rt: GlobalDungeonRuntime,
    mob: DungeonRunMobState,
    args: {
      expected: Vec3;
      players: Vec3[];
      anchors: Vec3[];
      track: {
        dungeonId: string;
        expected: Vec3;
        voidRecoveries: number;
        lastSeenInNeighborsAt?: number;
        lastHostNudgeAt?: number;
        missingHostSince?: number;
      };
    },
  ): boolean {
    if (!rt.cellDesc || !this.presets) return false;
    const allAnchors = this.presetCellAnchors.get(rt.dungeonId) || [];
    const anchor =
      allAnchors.find(
        (a) =>
          normalizeFormDesc(a.referenceFormDesc) ===
          normalizeFormDesc(mob.anchorReference),
      ) || allAnchors[0];
    if (!anchor) return false;

    const safePos = pickVoidRecoveryPos({
      expected: args.expected,
      players: args.players,
      anchors: args.anchors,
    });

    const oldFormId = mob.formId;
    const result = this.spawner.spawnOne({
      dungeonId: rt.dungeonId,
      cellFormDesc: rt.cellDesc,
      generation: rt.generation,
      templateId: mob.templateId,
      anchor: {
        ...anchor,
        position: { x: safePos.x, y: safePos.y, z: safePos.z },
      },
      resolveTemplate: (id) => this.presets!.requireTemplate(id),
      resolveBaseFormId: (t) => parseBaseFormId(t),
      requireConfirm: true,
    });

    if (!result.ok) {
      this.emit({
        event: "dungeon_mob_void_recover_failed",
        level: "WARN",
        dungeonId: rt.dungeonId,
        generation: rt.generation,
        formId: oldFormId,
        templateId: mob.templateId,
        reason: result.reason,
      });
      args.track.voidRecoveries += 1;
      return false;
    }

    // Swap identity before disabling old (avoid reconcile treating disable as death).
    this.mobRegistry.delete(oldFormId);
    mob.formId = result.mob.formId;
    this.mobRegistry.register(mob.formId, {
      dungeonId: rt.dungeonId,
      generation: mob.generation,
      templateId: mob.templateId,
    });
    rt.requiredFormIds = rt.runMobs.map((m) => m.formId);
    rt.aliveFormIds = rt.runMobs.filter((m) => !m.dead).map((m) => m.formId);

    if (rt.progressive) {
      const planned = rt.progressive.planned.find((p) => p.formId === oldFormId);
      if (planned) {
        planned.formId = mob.formId;
        planned.status = "SPAWNED";
      }
    }

    this.mobRecoveryTrack.delete(oldFormId);
    this.mobRecoveryTrack.set(mob.formId, {
      dungeonId: rt.dungeonId,
      expected: safePos,
      voidRecoveries: args.track.voidRecoveries + 1,
    });

    try {
      this.mp.set?.(oldFormId, "isDisabled", true);
    } catch {
      /* ignore */
    }

    this.emit({
      event: "dungeon_mob_void_recovered",
      level: "WARN",
      dungeonId: rt.dungeonId,
      generation: rt.generation,
      oldFormId,
      newFormId: mob.formId,
      templateId: mob.templateId,
      recoveryPos: [safePos.x, safePos.y, safePos.z],
      voidRecoveries: args.track.voidRecoveries + 1,
    });
    return true;
  }

  private evaluateProgressiveSpawn(
    rt: GlobalDungeonRuntime,
    opts?: { force?: boolean },
  ): void {
    if (rt.state !== "ACTIVE" || rt.spawnMode !== "progressive") return;
    if (!rt.progressive || !rt.runPlan || !rt.cellDesc) return;
    if (!this.presets) return;

    const now = this.clock.now();
    const cfg = rt.progressive.config;
    if (
      !opts?.force &&
      rt.progressive.lastEvalAt != null &&
      now - rt.progressive.lastEvalAt < cfg.spawnCheckMs
    ) {
      return;
    }
    rt.progressive.lastEvalAt = now;

    const isDisabled = (formId: number): boolean => {
      try {
        return this.mp.get?.(formId, "isDisabled") === true;
      } catch {
        return false;
      }
    };

    const activeAlive = countActiveAlivePlanned(
      rt.progressive.planned,
      rt.runMobs,
      isDisabled,
    );
    const playerPositions = this.listPlayerPositionsInCell(rt.cellDesc);
    // Without player positions (tests/eager), treat as origin so nearest anchors win.
    const positions =
      playerPositions.length > 0 ? playerPositions : [{ x: 0, y: 0, z: 0 }];

    const allAnchors = this.presetCellAnchors.get(rt.dungeonId) || [];
    const anchorsByRef = buildAnchorsByRef(allAnchors);
    const selection = selectProgressiveSpawnSlots({
      planned: rt.progressive.planned,
      anchorsByRef,
      playerPositions: positions,
      maxActiveMobs: cfg.maxActiveMobs,
      activeAliveCount: activeAlive,
      config: cfg,
    });

    if (selection.usedFallback) {
      this.emit({
        event: "dungeon_progressive_spawn_fallback",
        level: "DEBUG",
        dungeonId: rt.dungeonId,
        generation: rt.generation,
        slots: selection.slots,
        activeAlive,
        pending: rt.progressive.planned.filter((p) => p.status === "PENDING")
          .length,
      });
    }

    if (!selection.slots.length) {
      this.emitProgressiveSummaryIfChanged(rt, activeAlive);
      return;
    }

    let batchSpawned = 0;
    for (const slot of selection.slots) {
      const planned = rt.progressive.planned.find((p) => p.slot === slot);
      if (!planned || planned.status !== "PENDING") continue;
      const anchor = anchorsByRef.get(
        normalizeFormDesc(planned.anchorReference),
      );
      if (!anchor) {
        planned.spawnRetries += 1;
        if (planned.spawnRetries > cfg.maxSpawnRetries) {
          planned.status = "FAILED";
          this.failProgressiveDungeon(rt, `anchor_missing:${planned.anchorReference}`);
          return;
        }
        continue;
      }

      const nearestDist =
        playerPositions.length > 0
          ? Math.min(
              ...playerPositions.map((p) =>
                Math.hypot(
                  p.x - anchor.position.x,
                  p.y - anchor.position.y,
                  p.z - anchor.position.z,
                ),
              ),
            )
          : null;

      const result = this.spawner.spawnOne({
        dungeonId: rt.dungeonId,
        cellFormDesc: rt.cellDesc,
        generation: rt.generation,
        templateId: planned.templateId,
        anchor,
        resolveTemplate: (id) => this.presets!.requireTemplate(id),
        resolveBaseFormId: (t) => parseBaseFormId(t),
        requireConfirm: true,
        distanceToNearestPlayer: nearestDist,
      });

      if (!result.ok) {
        planned.spawnRetries += 1;
        this.emit({
          event: "dungeon_progressive_spawn_retry",
          level: "WARN",
          dungeonId: rt.dungeonId,
          generation: rt.generation,
          slot: planned.slot,
          retries: planned.spawnRetries,
          reason: result.reason,
        });
        if (planned.spawnRetries > cfg.maxSpawnRetries) {
          planned.status = "FAILED";
          this.failProgressiveDungeon(
            rt,
            `spawn_retries_exhausted:${planned.anchorReference}:${result.reason}`,
          );
          return;
        }
        continue;
      }

      planned.status = "SPAWNED";
      planned.formId = result.mob.formId;
      const mob: DungeonRunMobState = {
        formId: result.mob.formId,
        templateId: result.mob.templateId,
        anchorReference: result.mob.anchorReference,
        generation: rt.generation,
        dead: false,
        baseFormDesc: result.mob.baseFormDesc,
        tier: planned.tier,
        rank: planned.rank,
      };
      this.mobRegistry.register(mob.formId, {
        dungeonId: rt.dungeonId,
        generation: mob.generation,
        templateId: mob.templateId,
      });
      this.registerPresetSpawn(rt, mob);
      rt.runMobs.push(mob);
      rt.requiredFormIds = rt.runMobs.map((m) => m.formId);
      rt.aliveFormIds = rt.runMobs.filter((m) => !m.dead).map((m) => m.formId);
      batchSpawned += 1;
    }

    if (batchSpawned > 0) {
      const pending = rt.progressive.planned.filter(
        (p) => p.status === "PENDING",
      ).length;
      const totalSpawned = rt.progressive.planned.filter(
        (p) => p.status === "SPAWNED" || p.status === "DONE",
      ).length;
      this.emit({
        event: "dungeon_progressive_spawn_batch",
        dungeonId: rt.dungeonId,
        generation: rt.generation,
        spawnedThisBatch: batchSpawned,
        pending,
        activeAlive: countActiveAlivePlanned(
          rt.progressive.planned,
          rt.runMobs,
          isDisabled,
        ),
        totalSpawned,
        targetMobCount: rt.runPlan.totalMobs,
      });
      this.auditAndSuppressGhostActors(rt);
    }

    this.emitProgressiveSummaryIfChanged(
      rt,
      countActiveAlivePlanned(rt.progressive.planned, rt.runMobs, isDisabled),
    );
  }

  private emitProgressiveSummaryIfChanged(
    rt: GlobalDungeonRuntime,
    activeAlive: number,
  ): void {
    if (!rt.progressive || !rt.runPlan) return;
    const planned = rt.progressive.planned;
    const dead = rt.runMobs.filter(
      (m) => m.generation === rt.generation && m.dead,
    ).length;
    const pending = planned.filter((p) => p.status === "PENDING").length;
    const totalSpawned = planned.filter(
      (p) => p.status === "SPAWNED" || p.status === "DONE",
    ).length;
    const disabledCorpses = planned.filter(
      (p) => p.status === "DONE" || (p.cleanupAt != null && p.formId != null),
    ).length;
    const key = progressiveSummaryKey({
      target: rt.runPlan.totalMobs,
      spawned: totalSpawned,
      alive: activeAlive,
      dead,
      pending,
      disabledCorpses,
    });
    if (key === rt.progressive.lastSummaryKey) return;
    rt.progressive.lastSummaryKey = key;
    this.emit({
      event: "dungeon_progressive_summary",
      dungeonId: rt.dungeonId,
      generation: rt.generation,
      target: rt.runPlan.totalMobs,
      spawned: totalSpawned,
      alive: activeAlive,
      dead,
      pending,
      disabledCorpses,
    });
  }

  private failProgressiveDungeon(rt: GlobalDungeonRuntime, reason: string): void {
    rt.state = "INVALID";
    rt.invalidReason = reason;
    this.emit({
      event: "dungeon_invalid",
      level: "ERROR",
      dungeonId: rt.dungeonId,
      generation: rt.generation,
      reason,
      spawnMode: "progressive",
    });
  }

  private processProgressiveCorpseCleanup(rt: GlobalDungeonRuntime): void {
    if (!rt.progressive || rt.state !== "ACTIVE") return;
    const now = this.clock.now();
    for (const p of rt.progressive.planned) {
      if (p.status !== "SPAWNED" || p.cleanupAt == null || p.formId == null) {
        continue;
      }
      if (now < p.cleanupAt) continue;
      const mob = rt.runMobs.find((m) => m.formId === p.formId);
      if (!mob?.dead) {
        p.cleanupAt = undefined;
        continue;
      }
      try {
        this.mp.set?.(p.formId, "isDisabled", true);
        p.status = "DONE";
        p.cleanupAt = undefined;
        this.emit({
          event: "dungeon_progressive_corpse_cleanup",
          dungeonId: rt.dungeonId,
          generation: rt.generation,
          formId: p.formId,
        });
      } catch {
        /* ignore */
      }
    }
  }

  private scheduleProgressiveCorpseCleanup(
    rt: GlobalDungeonRuntime,
    formId: number,
  ): void {
    if (!rt.progressive) return;
    const planned = rt.progressive.planned.find((p) => p.formId === formId);
    if (!planned) return;
    const delayMs =
      rt.progressive.config.corpseCleanupDelaySeconds * 1000;
    planned.cleanupAt = this.clock.now() + delayMs;
  }

  /** Spawn all planned mobs for the generation (fill-all). */
  private spawnPresetGeneration(
    rt: GlobalDungeonRuntime,
  ): { ok: true } | { ok: false; reason: string } {
    if (!this.presets) {
      return { ok: false, reason: "presets_unavailable" };
    }
    if (!rt.cellDesc) {
      return { ok: false, reason: "preset_spawn_context_missing" };
    }
    if (!rt.runPlan?.mobs?.length) {
      return { ok: false, reason: "run_plan_missing" };
    }

    const allAnchors = this.presetCellAnchors.get(rt.dungeonId) || [];
    const refs = rt.runPlan.mobs.map((m) => m.anchorReference);
    const resolved = resolveAnchorsByReferences(allAnchors, refs);
    if (!resolved.ok) {
      return { ok: false, reason: resolved.reason };
    }
    const anchors = resolved.selected;
    const templateIds = rt.runPlan.mobs.map((m) => m.templateId);

    this.presetAnchors.set(rt.dungeonId, anchors);
    this.presetTemplateSeq.set(rt.dungeonId, templateIds);
    this.presetMobPlan.set(
      rt.dungeonId,
      rt.runPlan.mobs.map((m) => ({
        templateId: m.templateId,
        tier: m.tier,
      })),
    );

    // Suppress every catalog ACHR for the CELL before placing Crows mobs.
    const vanillaAnchors =
      this.presetVanillaAnchors.get(rt.dungeonId) || allAnchors;
    for (const a of vanillaAnchors) {
      this.pendingSuppression.trySuppress(rt.dungeonId, a.referenceFormDesc);
    }

    const result = this.spawner.spawnAll({
      dungeonId: rt.dungeonId,
      cellFormDesc: rt.cellDesc,
      generation: rt.generation,
      templateIds,
      anchors,
      resolveTemplate: (id) => this.presets!.requireTemplate(id),
      resolveBaseFormId: (t) => parseBaseFormId(t),
    });

    if (!result.ok) {
      this.spawner.cleanupMobs(result.spawned.map((m) => m.formId));
      for (const m of result.spawned) {
        this.mobRegistry.delete(m.formId);
      }
      return { ok: false, reason: result.reason };
    }

    const mobs: DungeonRunMobState[] = result.mobs.map((m, i) => ({
      formId: m.formId,
      templateId: m.templateId,
      anchorReference: m.anchorReference,
      generation: rt.generation,
      dead: false,
      baseFormDesc: m.baseFormDesc,
      tier: rt.runPlan!.mobs[i]?.tier,
      rank: rt.runPlan!.mobs[i]?.rank,
    }));

    for (const m of mobs) {
      this.mobRegistry.register(m.formId, {
        dungeonId: rt.dungeonId,
        generation: m.generation,
        templateId: m.templateId,
      });
      this.registerPresetSpawn(rt, m);
    }

    rt.runMobs = mobs;
    rt.deathGeneration = {};
    rt.requiredFormIds = rt.runMobs.map((m) => m.formId);
    rt.aliveFormIds = rt.runMobs.filter((m) => !m.dead).map((m) => m.formId);
    rt.selectedAnchorRefs = anchors.map((a) =>
      normalizeFormDesc(a.referenceFormDesc),
    );

    this.auditAndSuppressGhostActors(rt);

    this.emit({
      event: "dungeon_mobs_spawned",
      dungeonId: rt.dungeonId,
      generation: rt.generation,
      presetId: rt.presetId,
      difficulty: rt.difficulty,
      mobCount: mobs.length,
      anchorCount: anchors.length,
    });

    return { ok: true };
  }

  private onPresetMobDeath(
    formId: number,
    dungeonId: string,
    killerId: number,
  ): void {
    const rt = this.runtimes.get(dungeonId);
    if (!rt || rt.mode !== "preset") return;

    const mob = rt.runMobs.find((m) => m.formId === formId);
    if (!mob) return;

    if (
      mob.generation !== rt.generation ||
      rt.closedGenerations.includes(mob.generation)
    ) {
      this.emit({
        event: "dungeon_preset_death_ignored_stale",
        dungeonId,
        formId,
        mobGeneration: mob.generation,
        runGeneration: rt.generation,
      });
      return;
    }

    if (rt.state !== "ACTIVE") return;

    if (mob.dead || rt.deathGeneration[formId] === rt.generation) {
      return;
    }

    mob.dead = true;
    rt.deathGeneration[formId] = rt.generation;
    rt.aliveFormIds = rt.aliveFormIds.filter((id) => id !== formId);

    this.emit({
      event: "dungeon_monster_death",
      dungeonId: rt.dungeonId,
      generation: rt.generation,
      formId,
      templateId: mob.templateId,
      mode: "preset",
      aliveRemaining: rt.aliveFormIds.length,
    });

    void this.reportPresetXp(rt, mob, killerId);

    if (rt.spawnMode === "progressive") {
      this.scheduleProgressiveCorpseCleanup(rt, formId);
      // Refill slots immediately when capacity frees (still throttled unless force).
      this.evaluateProgressiveSpawn(rt, { force: true });
    }

    const current = rt.runMobs.filter((m) => m.generation === rt.generation);
    if (!current.length || !current.every((m) => m.dead)) {
      return;
    }

    this.clearDungeon(rt);
  }

  /**
   * Some placed actors die without a reliable onDeath callback.
   * Poll isDead / isDisabled on ACTIVE run mobs so CLEAR is not stuck forever.
   * isDisabled on a runMob is treated as gone — runMobs must never be suppressed
   * while ACTIVE; if they are, chests would stay locked forever.
   */
  private reconcilePresetDeaths(rt: GlobalDungeonRuntime): void {
    if (rt.state !== "ACTIVE" || rt.mode !== "preset") return;
    if (rt.pendingSpawn) return;
    // Progressive: only spawned runMobs — never planned PENDING slots.

    for (const mob of rt.runMobs) {
      if (mob.generation !== rt.generation || mob.dead) continue;

      let reason: string | null = null;
      if (isActorDead(this.mp, mob.formId)) {
        reason = "isDead_without_onDeath";
      } else {
        try {
          if (this.mp.get?.(mob.formId, "isDisabled") === true) {
            reason = "isDisabled_without_onDeath";
          }
        } catch {
          /* ignore */
        }
      }
      if (!reason) continue;

      this.emit({
        event: "dungeon_death_reconciled",
        level: "WARN",
        dungeonId: rt.dungeonId,
        generation: rt.generation,
        formId: mob.formId,
        templateId: mob.templateId,
        reason,
      });
      this.onPresetMobDeath(mob.formId, rt.dungeonId, 0);
    }
  }

  private dungeonSpawnId(
    rt: GlobalDungeonRuntime,
    mob: DungeonRunMobState,
  ): string {
    return `dungeon:${rt.dungeonId}:${mob.anchorReference}:g${mob.generation}`;
  }

  private dungeonEncounterId(
    rt: GlobalDungeonRuntime,
    mob: DungeonRunMobState,
  ): string | undefined {
    return rt.presetId
      ? `dungeon_preset:${rt.presetId}:d${rt.difficulty ?? 0}:t${mob.tier || "NORMAL"}`
      : undefined;
  }

  private registerPresetSpawn(
    rt: GlobalDungeonRuntime,
    mob: DungeonRunMobState,
  ): void {
    if (!this.combatApi?.registerSpawn) return;
    void this.combatApi.registerSpawn({
      spawnId: this.dungeonSpawnId(rt, mob),
      templateId: mob.templateId,
      level: 1,
      encounterId: this.dungeonEncounterId(rt, mob),
      baseFormDesc: mob.baseFormDesc,
      referenceFormDesc: mob.anchorReference,
      cellDesc: rt.cellDesc,
    });
  }

  private async reportPresetXp(
    rt: GlobalDungeonRuntime,
    mob: DungeonRunMobState,
    killerId: number,
  ): Promise<void> {
    if (!this.combatApi) return;
    const characterId = this.resolveKillerForDungeon(rt, killerId);
    if (!characterId) {
      this.emit({
        event: "dungeon_preset_xp_skipped",
        dungeonId: rt.dungeonId,
        formId: mob.formId,
        reason: "no_resolvable_killer",
      });
      return;
    }
    const spawnId = this.dungeonSpawnId(rt, mob);
    try {
      await this.combatApi.reportKill({
        spawnId,
        killerCharacterId: characterId,
        templateId: mob.templateId,
        referenceFormDesc: mob.anchorReference,
        baseFormDesc: mob.baseFormDesc,
        cellDesc: rt.cellDesc,
        killerActorFormId: killerId || undefined,
        encounterId: this.dungeonEncounterId(rt, mob),
      });
    } catch (err) {
      this.emit({
        event: "dungeon_preset_xp_error",
        level: "WARN",
        dungeonId: rt.dungeonId,
        formId: mob.formId,
        error: String(err),
      });
    }
  }

  private resolveKillerCharacterId(killerActorId: number): string | undefined {
    if (!killerActorId || !this.resolveCharacterId || !this.mp.getUserByActor) {
      return undefined;
    }
    try {
      const userId = this.mp.getUserByActor(killerActorId);
      if (typeof userId === "number" && userId >= 0) {
        return this.resolveCharacterId(userId);
      }
    } catch {
      return undefined;
    }
    return undefined;
  }

  /**
   * Prefer onDeath killer. If missing (isDead reconcile without callback),
   * award to a player currently in the dungeon cell.
   */
  private resolveKillerForDungeon(
    rt: GlobalDungeonRuntime,
    killerId: number,
  ): string | undefined {
    const direct = this.resolveKillerCharacterId(killerId);
    if (direct) return direct;
    if (!rt.cellDesc) return undefined;
    for (const actorId of this.listPlayerActorIdsInCell(rt.cellDesc)) {
      const cid = this.resolveKillerCharacterId(actorId);
      if (cid) return cid;
    }
    return undefined;
  }

  private listPlayerActorIdsInCell(cellDesc: string): number[] {
    const want = normalizeFormDesc(cellDesc);
    if (!want) return [];
    const out: number[] = [];
    try {
      const online = (this.mp.get?.(0, "onlinePlayers") as number[]) || [];
      for (const actorId of online) {
        try {
          const id = Number(actorId);
          const cell = normalizeFormDesc(
            String(this.mp.get?.(id, "worldOrCellDesc") || ""),
          );
          if (cell === want) out.push(id);
        } catch {
          /* ignore */
        }
      }
    } catch {
      return out;
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Legacy registration
  // ---------------------------------------------------------------------------

  private registerLegacyDungeon(config: DungeonConfig): GlobalDungeonRuntime {
    const reset = resolveReset(config);
    const cellRaw = config.cell ? canonicalFormDesc(config.cell) : "";
    const cellDesc =
      cellRaw && !isPlaceholderFormDesc(cellRaw) ? cellRaw : undefined;
    const blockAll =
      config.blockAllContainersInCell === true && !!cellDesc;
    const holdNativeRespawn = config.holdNativeRespawn !== false;

    const objectives: DungeonObjectiveActor[] = [];
    const unresolvedRequired: string[] = [];

    for (const actor of config.actors || []) {
      const required = actor.required !== false;
      const formId = resolveFormId(this.mp, actor.reference);
      if (formId == null) {
        if (required) unresolvedRequired.push(actor.id || actor.reference);
        else {
          this.emit({
            event: "dungeon_optional_actor_unresolved",
            level: "WARN",
            dungeonId: config.dungeonId,
            actorId: actor.id,
            reference: actor.reference,
          });
        }
        continue;
      }
      objectives.push({
        id: actor.id,
        referenceDesc: normalizeFormDesc(actor.reference),
        runtimeFormId: formId,
        source: "VANILLA",
        required,
      });
    }

    const stashes = this.resolveStashes(config);

    if ((config.actors || []).some((a) => a.required !== false) && unresolvedRequired.length) {
      return this.failClosed(
        config.dungeonId,
        `required_actors_unresolved:${unresolvedRequired.join(",")}`,
        objectives,
        stashes,
        { cellDesc, blockAll, holdNativeRespawn, reset, mode: "legacy" },
      );
    }
    if (objectives.filter((o) => o.required).length === 0) {
      return this.failClosed(
        config.dungeonId,
        "no_required_actors_resolved",
        objectives,
        stashes,
        { cellDesc, blockAll, holdNativeRespawn, reset, mode: "legacy" },
      );
    }

    if ((config.stashes || []).length > 0) {
      const unresolvedStashes = (config.stashes || [])
        .filter((s) => s.required !== false)
        .filter((s) => !stashes.find((x) => x.stashId === s.stashId))
        .map((s) => s.stashId || s.reference);
      if (unresolvedStashes.length > 0) {
        return this.failClosed(
          config.dungeonId,
          `required_stashes_unresolved:${unresolvedStashes.join(",")}`,
          objectives,
          stashes,
          { cellDesc, blockAll, holdNativeRespawn, reset, mode: "legacy" },
        );
      }
    }

    const requiredFormIds = objectives
      .filter((o) => o.required)
      .map((o) => o.runtimeFormId);
    const aliveFormIds = requiredFormIds.filter(
      (id) => !isActorDead(this.mp, id),
    );

    const now = this.clock.now();
    const rt: GlobalDungeonRuntime = {
      dungeonId: config.dungeonId,
      generation: 1,
      state: "ACTIVE",
      startedAt: now,
      cellDesc,
      blockAllContainersInCell: blockAll,
      holdNativeRespawn,
      reset,
      mode: "legacy",
      runMobs: [],
      closedGenerations: [],
      objectives,
      stashes,
      requiredFormIds: [...requiredFormIds],
      aliveFormIds: [...aliveFormIds],
      deathGeneration: {},
    };

    for (const s of stashes) {
      try {
        this.baselines.captureIfNeeded(
          this.mp,
          config.dungeonId,
          s.referenceId,
          "stash",
        );
      } catch (err) {
        return this.failClosed(
          config.dungeonId,
          `stash_baseline_failed:${s.stashId}:${String(err)}`,
          objectives,
          stashes,
          { cellDesc, blockAll, holdNativeRespawn, reset, mode: "legacy" },
        );
      }
    }
    this.persistStashBaselines();

    this.runtimes.set(config.dungeonId, rt);
    this.indexObjectives(config.dungeonId, objectives);
    this.lootAccess.configureDungeon(config.dungeonId, {
      cellDesc,
      blockAllContainersInCell: blockAll,
      stashIds: stashes.map((s) => s.referenceId),
    });

    this.emit({
      event: "dungeon_active",
      dungeonId: config.dungeonId,
      generation: 1,
      mode: "legacy",
      cell: cellDesc || null,
      blockAllContainersInCell: blockAll,
      requireEmptyCell: reset.requireEmptyCell,
      delaySeconds: reset.delaySeconds,
    });

    if (rt.aliveFormIds.length === 0) {
      this.clearDungeon(rt);
    }

    return rt;
  }

  private resolveStashes(config: DungeonConfig): DungeonStashBinding[] {
    const stashes: DungeonStashBinding[] = [];
    for (const stash of config.stashes || []) {
      const required = stash.required !== false;
      const formId = resolveFormId(this.mp, stash.reference);
      if (formId == null) {
        if (!required) {
          this.emit({
            event: "dungeon_optional_stash_unresolved",
            level: "WARN",
            dungeonId: config.dungeonId,
            stashId: stash.stashId,
          });
        }
        continue;
      }
      stashes.push({
        stashId: stash.stashId,
        referenceDesc: normalizeFormDesc(stash.reference),
        referenceId: formId,
        required,
      });
    }
    return stashes;
  }

  // ---------------------------------------------------------------------------
  // Clear / reset
  // ---------------------------------------------------------------------------

  private onContainerDiscovered(
    dungeonId: string,
    containerId: number,
    kind: "stash" | "cell",
    state: import("./types").DungeonState,
  ): void {
    const rt = this.runtimes.get(dungeonId);

    // Recover INVALID from missing containers: capture baseline, resume ACTIVE, CLEAR.
    if (
      state === "INVALID" &&
      rt &&
      rt.invalidReason === "reward_no_containers"
    ) {
      this.baselines.captureIfNeeded(this.mp, dungeonId, containerId, kind);
      if (kind === "stash") this.persistStashBaselines();
      rt.state = "ACTIVE";
      rt.invalidReason = undefined;
      rt.awaitingRewardContainers = true;
      this.emit({
        event: "dungeon_reward_containers_recovered",
        dungeonId,
        generation: rt.generation,
        containerId,
        kind,
      });
      this.clearDungeon(rt);
      return;
    }

    if (state === "ACTIVE" || state === "RESETTING" || state === "INVALID") {
      if (state === "ACTIVE") {
        this.baselines.captureIfNeeded(this.mp, dungeonId, containerId, kind);
        if (kind === "stash") this.persistStashBaselines();
        // Late discovery after all mobs died — finish CLEAR + rewards.
        if (rt?.awaitingRewardContainers) {
          void this.finishClearWithRewards(rt, { allowEmptyMobs: true });
        }
      }
      return;
    }
    const existing = this.baselines.get(containerId);
    if (!existing || existing.status !== "OK") {
      this.baselines.markUnknown(dungeonId, containerId, kind);
      this.emit({
        event: "dungeon_container_baseline_unknown",
        level: "WARN",
        dungeonId,
        containerId,
        reason: "discovered_after_cleared_without_prior_baseline",
      });
    }
  }

  private clearDungeon(rt: GlobalDungeonRuntime): void {
    if (rt.state !== "ACTIVE") return;
    // Lazy dungeons with no spawn yet are not clearable.
    if (rt.pendingSpawn) return;
    if (rt.mode === "preset") {
      if (rt.spawnMode === "progressive" && rt.progressive && rt.runPlan) {
        if (
          !progressiveClearReady({
            targetMobCount: rt.runPlan.totalMobs,
            planned: rt.progressive.planned,
            runMobs: rt.runMobs,
            generation: rt.generation,
          })
        ) {
          return;
        }
      } else {
        const current = rt.runMobs.filter((m) => m.generation === rt.generation);
        if (!current.length || !current.every((m) => m.dead)) return;
        if (rt.runPlan && current.length < rt.runPlan.totalMobs) return;
      }
    } else if (rt.aliveFormIds.length !== 0) {
      return;
    }

    void this.finishClearWithRewards(rt);
  }

  /** Apply rewards + transition ACTIVE → CLEARED (shared by normal clear and force-clear). */
  private finishClearWithRewards(
    rt: GlobalDungeonRuntime,
    opts?: { allowEmptyMobs?: boolean },
  ): void {
    if (rt.state !== "ACTIVE") return;
    if (rt.pendingSpawn) return;

    if (!opts?.allowEmptyMobs && rt.mode === "preset") {
      if (rt.spawnMode === "progressive" && rt.progressive && rt.runPlan) {
        if (
          !progressiveClearReady({
            targetMobCount: rt.runPlan.totalMobs,
            planned: rt.progressive.planned,
            runMobs: rt.runMobs,
            generation: rt.generation,
          })
        ) {
          return;
        }
      } else {
        const current = rt.runMobs.filter((m) => m.generation === rt.generation);
        if (!current.length || !current.every((m) => m.dead)) return;
        if (rt.runPlan && current.length < rt.runPlan.totalMobs) return;
      }
    }

    // Rewards MUST be written while containers are still locked (ACTIVE).
    // Sem backend: caminho síncrono (testes / gamemode isolado).
    // Com backend: registra loot autoritativo antes de CLEARED.
    if (this.inventoryBackend) {
      void this.finishClearWithRewardsAsync(rt);
      return;
    }
    this.applyClearAfterReward(rt, this.generateAndApplyRewards(rt));
  }

  private async finishClearWithRewardsAsync(rt: GlobalDungeonRuntime): Promise<void> {
    if (rt.state !== "ACTIVE") return;
    const reward = await this.generateAndApplyRewardsAsync(rt);
    this.applyClearAfterReward(rt, reward);
  }

  private applyClearAfterReward(
    rt: GlobalDungeonRuntime,
    reward: { ok: boolean; reason?: string },
  ): void {
    if (rt.state !== "ACTIVE") return;
    if (!reward.ok) {
      // No CONT known yet: stay ACTIVE + locked until Activate/spatial discovers one.
      if (reward.reason === "reward_no_containers") {
        if (!rt.awaitingRewardContainers) {
          rt.awaitingRewardContainers = true;
          this.emit({
            event: "dungeon_reward_waiting_containers",
            level: "WARN",
            dungeonId: rt.dungeonId,
            generation: rt.generation,
            message:
              "all mobs cleared but no CONT known yet — stay locked until discovery",
          });
        }
        return;
      }
      rt.state = "INVALID";
      rt.invalidReason = reward.reason || "reward_generation_failed";
      rt.awaitingRewardContainers = false;
      this.emit({
        event: "dungeon_invalid",
        level: "ERROR",
        dungeonId: rt.dungeonId,
        generation: rt.generation,
        reason: rt.invalidReason,
      });
      return;
    }

    const now = this.clock.now();
    rt.awaitingRewardContainers = false;
    rt.state = "CLEARED";
    rt.clearedAt = now;
    rt.resetAt = now + rt.reset.delaySeconds * 1000;
    rt.resetScheduledLogged = false;
    rt.waitingPlayersLogged = false;

    this.emit({
      event: "dungeon_cleared",
      dungeonId: rt.dungeonId,
      generation: rt.generation,
      mode: rt.mode,
      resetAt: rt.resetAt,
      rewardSeed: rt.rewardSeed ?? null,
    });
  }

  private resolveDifficultyName(rt: GlobalDungeonRuntime): DifficultyName {
    if (rt.difficulty && DIFFICULTY_ID_TO_NAME[rt.difficulty]) {
      return DIFFICULTY_ID_TO_NAME[rt.difficulty];
    }
    return "MEDIUM";
  }

  /**
   * Reward containers:
   * 1) explicit stashes[]
   * 2) else OK baselines (discovered during ACTIVE)
   * 3) else lazy cellContainers known to DungeonLootAccess
   *
   * Does NOT invent CELL enumeration — only known registries + spatial neighbors.
   */
  private resolveRewardContainers(
    rt: GlobalDungeonRuntime,
  ): DungeonRewardContainer[] {
    if (rt.stashes.length > 0) {
      return rt.stashes.map((s) => ({
        containerId: s.referenceId,
        kind: "stash" as const,
      }));
    }

    const baselined = this.baselines
      .listForDungeon(rt.dungeonId)
      .filter((r) => r.status === "OK");
    if (baselined.length > 0) {
      return baselined.map((r) => ({
        containerId: r.containerId,
        kind: r.kind,
      }));
    }

    return this.lootAccess.listCellContainerIds(rt.dungeonId).map((id) => ({
      containerId: id,
      kind: "cell" as const,
    }));
  }

  /**
   * SkyMP spatial discovery (same pattern as VanillaNpcObserver):
   * walk online players in the dungeon cell → read neighbors → register CONT.
   * Does not enumerate the whole CELL; only forms already streamed near players.
   * @returns number of newly observed dungeon containers this pass
   */
  discoverNearbyContainersForDungeon(rt: GlobalDungeonRuntime): number {
    if (rt.state !== "ACTIVE") return 0;
    if (!rt.cellDesc) return 0;
    if (!rt.blockAllContainersInCell && rt.stashes.length > 0) {
      // Explicit stashes already registered; spatial scan still useful for
      // blockAllContainersInCell auto-preset, but harmless if stashes exist.
    }
    if (!this.mp.get) return 0;

    const want = normalizeFormDesc(rt.cellDesc);
    if (!want) return 0;

    let newly = 0;
    let online: number[] = [];
    try {
      online = (this.mp.get(0, "onlinePlayers") as number[]) || [];
    } catch {
      return 0;
    }

    for (const actorIdRaw of online) {
      const actorId = Number(actorIdRaw);
      if (!Number.isFinite(actorId) || actorId <= 0) continue;

      let playerCell = "";
      try {
        playerCell = normalizeFormDesc(
          String(this.mp.get(actorId, "worldOrCellDesc") || ""),
        );
      } catch {
        continue;
      }
      if (playerCell !== want) continue;

      // MUST use `neighbors` (listeners+emitters = MpObjectReference incl. CONT).
      // `actorNeighbors` is actors-only — preferring it skipped every chest.
      let neighbors: number[] = [];
      try {
        const raw = this.mp.get(actorId, "neighbors") as number[] | undefined;
        if (Array.isArray(raw)) neighbors = raw.map(Number);
      } catch {
        continue;
      }

      for (const formId of neighbors) {
        if (!formId || formId >= 0xff000000) continue;
        if (!this.isContainerForm(formId)) continue;

        let formCell = "";
        try {
          formCell = normalizeFormDesc(
            String(this.mp.get(formId, "worldOrCellDesc") || ""),
          );
        } catch {
          formCell = "";
        }
        const cellForObserve = formCell || playerCell;
        if (cellForObserve !== want) continue;

        const before = this.lootAccess.listCellContainerIds(rt.dungeonId);
        const known =
          before.includes(formId) ||
          this.lootAccess.isDungeonStash(formId) ||
          this.baselines.get(formId)?.status === "OK";

        const ok = this.lootAccess.observeContainer(
          formId,
          cellForObserve,
          "CONT",
        );
        if (ok && !known) newly += 1;
      }
    }

    if (newly > 0) {
      this.emit({
        event: "dungeon_container_spatial_discovered",
        dungeonId: rt.dungeonId,
        generation: rt.generation,
        newly,
        knownTotal:
          rt.stashes.length +
          this.lootAccess.listCellContainerIds(rt.dungeonId).length,
      });
    }
    return newly;
  }

  /** CONT base record only — never DOOR/ACTI/FURN/NPC. */
  private isContainerForm(formId: number): boolean {
    try {
      const t = String(this.mp.get?.(formId, "type") || "");
      if (t === "MpActor") return false;
    } catch {
      // continue
    }

    const recordType = this.resolveEspmBaseType(formId);
    return recordType === "CONT";
  }

  private resolveEspmBaseType(formId: number): string | null {
    if (!this.mp.lookupEspmRecordById) return null;

    let baseId: number | null = null;
    try {
      const baseDesc = this.mp.get?.(formId, "baseDesc");
      if (typeof baseDesc === "string" && baseDesc && this.mp.getIdFromDesc) {
        const id = Number(this.mp.getIdFromDesc(baseDesc));
        if (Number.isFinite(id) && id > 0) baseId = id;
      }
    } catch {
      baseId = null;
    }

    const lookupId = baseId && baseId > 0 ? baseId : formId;
    try {
      const res = this.mp.lookupEspmRecordById(lookupId);
      let recordType = res?.record?.type ? String(res.record.type) : null;
      if (recordType === "REFR" && baseId && baseId !== lookupId) {
        const res2 = this.mp.lookupEspmRecordById(baseId);
        recordType = res2?.record?.type ? String(res2.record.type) : recordType;
      }
      return recordType ? recordType.toUpperCase() : null;
    } catch {
      return null;
    }
  }

  /**
   * Generate + write rewards while still ACTIVE (containers blocked).
   * Inventory policy: REPLACE (not merge) — vanilla CONT contents are overwritten
   * with the Crows reward for this generation; RESET restores baseline.
   * Fail-closed: returns ok=false → caller keeps locked / INVALID.
   */
  private generateAndApplyRewards(
    rt: GlobalDungeonRuntime,
  ): { ok: boolean; reason?: string } {
    return this.generateAndApplyRewardsCore(rt, null) as {
      ok: boolean;
      reason?: string;
    };
  }

  private async generateAndApplyRewardsAsync(
    rt: GlobalDungeonRuntime,
  ): Promise<{ ok: boolean; reason?: string }> {
    return await this.generateAndApplyRewardsCore(rt, this.inventoryBackend);
  }

  private generateAndApplyRewardsCore(
    rt: GlobalDungeonRuntime,
    backend: import("./inventoryBackend").InventoryBackendClient | null,
  ): { ok: boolean; reason?: string } | Promise<{ ok: boolean; reason?: string }> {
    if (!this.rewardService) {
      this.emit({
        event: "dungeon_reward_skipped",
        level: "WARN",
        dungeonId: rt.dungeonId,
        generation: rt.generation,
        reason: "reward_service_unavailable",
      });
      // Soft-skip preserves legacy when config absent; containers unlock empty/vanilla.
      return { ok: true };
    }

    if (rt.rewardGeneratedGeneration === rt.generation) {
      this.emit({
        event: "dungeon_reward_already_generated",
        level: "DEBUG",
        dungeonId: rt.dungeonId,
        generation: rt.generation,
        rewardSeed: rt.rewardSeed ?? null,
      });
      return { ok: true };
    }

    try {
      // Last-chance spatial sweep before CLEAR (players often near last mob).
      this.discoverNearbyContainersForDungeon(rt);

      const containers = this.resolveRewardContainers(rt);
      if (containers.length === 0) {
        this.emit({
          event: "dungeon_reward_no_containers",
          level: "WARN",
          dungeonId: rt.dungeonId,
          generation: rt.generation,
          presetId: rt.presetId || "legacy",
          message:
            "no reward containers known at CLEAR — stay locked until CONT discovery",
        });
        return { ok: false, reason: "reward_no_containers" };
      }

      const salt =
        rt.selectionSeed != null
          ? rt.selectionSeed >>> 0
          : Math.floor(this.random.next() * 0xffffffff) >>> 0;
      const rewardSeed = deriveRewardSeed(rt.dungeonId, rt.generation, salt);
      const difficulty = this.resolveDifficultyName(rt);

      const generated = this.rewardService.generateRewards({
        dungeonId: rt.dungeonId,
        generation: rt.generation,
        presetId: rt.presetId || "legacy",
        difficulty,
        containers,
        seed: rewardSeed,
      });

      const writeLocal = (): { ok: boolean; reason?: string } => {
        for (const cr of generated.containerRewards) {
          writeInventory(this.mp, cr.containerId, {
            entries: cr.entries.map((e) => ({
              baseId: e.baseId,
              count: e.count,
            })),
          });
          try {
            this.mp.set?.(cr.containerId, "private.crowsDungeonReward", {
              dungeonId: rt.dungeonId,
              generation: rt.generation,
              difficulty: generated.difficulty,
              generated: true,
              seed: generated.rewardSeed,
              policy: "REPLACE",
            });
          } catch {
            // optional metadata — ignore
          }
        }

        rt.rewardGeneratedGeneration = rt.generation;
        rt.rewardSeed = generated.rewardSeed;

        this.emit({
          event: "dungeon_reward_generated",
          dungeonId: rt.dungeonId,
          generation: rt.generation,
          presetId: rt.presetId || "legacy",
          difficulty: generated.difficulty,
          rewardSeed: generated.rewardSeed,
          itemRolls: generated.itemRolls.length,
          gold: generated.gold,
          containerCount: containers.length,
          containersWritten: generated.containerRewards.length,
          inventoryPolicy: "REPLACE",
          rarities: generated.rarities,
        });
        return { ok: true };
      };

      if (backend) {
        return backend
          .registerDungeonRewards({
            dungeonId: rt.dungeonId,
            generation: rt.generation,
            lootSeed: generated.rewardSeed,
            idempotencyKey: `dungeon-reward:${rt.dungeonId}:${rt.generation}:${generated.rewardSeed}`,
            containers: generated.containerRewards.map((cr) => ({
              containerId: cr.containerId,
              items: cr.entries.map((e) => ({
                baseId: e.baseId,
                count: e.count,
              })),
            })),
          })
          .then((registered) => {
            if (!registered || registered.ok === false) {
              this.emit({
                event: "dungeon_reward_backend_failed",
                level: "ERROR",
                dungeonId: rt.dungeonId,
                generation: rt.generation,
              });
              return { ok: false, reason: "reward_backend_failed" };
            }
            return writeLocal();
          });
      }

      return writeLocal();
    } catch (err) {
      this.emit({
        event: "dungeon_reward_failed",
        level: "ERROR",
        dungeonId: rt.dungeonId,
        generation: rt.generation,
        error: String(err),
      });
      return { ok: false, reason: "reward_generation_failed" };
    }
  }

  private beginReset(rt: GlobalDungeonRuntime): void {
    if (rt.state !== "CLEARED") return;
    if (rt.resettingStarted) return;
    rt.resettingStarted = true;

    const previousGeneration = rt.generation;
    rt.state = "RESETTING";

    this.emit({
      event: "dungeon_reset_started",
      dungeonId: rt.dungeonId,
      generation: previousGeneration,
      mode: rt.mode,
    });

    if (rt.mode === "preset") {
      this.beginPresetReset(rt, previousGeneration);
      return;
    }
    this.beginLegacyReset(rt, previousGeneration);
  }

  private beginPresetReset(
    rt: GlobalDungeonRuntime,
    previousGeneration: number,
  ): void {
    // Mark old generation closed
    if (!rt.closedGenerations.includes(previousGeneration)) {
      rt.closedGenerations.push(previousGeneration);
    }

    // Cleanup old dynamic mobs
    const oldIds = rt.runMobs
      .filter((m) => m.generation === previousGeneration)
      .map((m) => m.formId);
    this.spawner.cleanupMobs(oldIds);
    this.mobRegistry.clearDungeon(rt.dungeonId, previousGeneration);
    for (const id of oldIds) {
      this.mobRecoveryTrack.delete(id);
    }

    // Reset explicit stashes
    let containerFail = false;
    for (const rec of this.baselines.listForDungeon(rt.dungeonId)) {
      if (rec.status !== "OK") continue;
      try {
        const ok = this.baselines.restore(this.mp, rec.containerId);
        this.emit({
          event: "dungeon_container_reset",
          dungeonId: rt.dungeonId,
          containerId: rec.containerId,
          ok,
          kind: rec.kind,
        });
        if (!ok) containerFail = true;
      } catch (err) {
        containerFail = true;
        this.emit({
          event: "dungeon_container_reset",
          level: "ERROR",
          dungeonId: rt.dungeonId,
          containerId: rec.containerId,
          ok: false,
          error: String(err),
        });
      }
    }

    if (containerFail) {
      rt.state = "INVALID";
      rt.invalidReason = "container_reset_failed";
      this.emit({
        event: "dungeon_invalid",
        level: "ERROR",
        dungeonId: rt.dungeonId,
        reason: rt.invalidReason,
      });
      return;
    }

    // Vanilla anchors stay disabled — do NOT re-enable
    const previousPresetId = rt.presetId;
    rt.lastPresetId = previousPresetId;
    rt.generation = previousGeneration + 1;
    rt.rewardSeed = undefined;
    rt.rewardGeneratedGeneration = undefined;
    rt.awaitingRewardContainers = false;
    rt.clearedAt = undefined;
    rt.resetAt = undefined;
    rt.resettingStarted = false;
    rt.resetScheduledLogged = false;
    rt.waitingPlayersLogged = false;
    rt.runMobs = [];
    rt.requiredFormIds = [];
    rt.aliveFormIds = [];
    rt.deathGeneration = {};
    rt.runPlan = undefined;
    rt.progressive = undefined;

    // Random mode: roll a new theme for this generation (anti-repeat via lastPresetId).
    // Fixed mode: re-plan fill-all composition with same theme.
    {
      const allAnchors = this.presetCellAnchors.get(rt.dungeonId);
      if (!allAnchors?.length) {
        rt.state = "INVALID";
        rt.invalidReason = "preset_cell_anchors_missing";
        this.emit({
          event: "dungeon_invalid",
          level: "ERROR",
          dungeonId: rt.dungeonId,
          reason: rt.invalidReason,
        });
        return;
      }
      const fillAll = this.fillAllByDungeon.get(rt.dungeonId) === true;
      const planned = this.planPresetGeneration({
        dungeonId: rt.dungeonId,
        selectionMode:
          rt.presetSelectionMode === "random" ? "random" : "fixed",
        fixedPresetId:
          rt.presetSelectionMode === "random" ? undefined : rt.presetId,
        allAnchors,
        fillAllAnchors: fillAll,
        lastPresetId: rt.lastPresetId,
        generation: rt.generation,
      });
      if (!planned.ok) {
        rt.state = "INVALID";
        rt.invalidReason = planned.reason;
        this.emit({
          event: "dungeon_invalid",
          level: "ERROR",
          dungeonId: rt.dungeonId,
          reason: planned.reason,
        });
        return;
      }
      rt.presetId = planned.preset.id;
      rt.difficulty = planned.difficulty ?? rt.difficulty;
      rt.selectionSeed = planned.selectionSeed ?? rt.selectionSeed;
      rt.runPlan = planned.runPlan;
      rt.selectedAnchorRefs = planned.selectedAnchors.map((a) =>
        normalizeFormDesc(a.referenceFormDesc),
      );
      this.presetAnchors.set(rt.dungeonId, planned.selectedAnchors);
      this.presetTemplateSeq.set(
        rt.dungeonId,
        planned.plan.map((p) => p.templateId),
      );
      this.presetMobPlan.set(rt.dungeonId, planned.plan);
      for (const a of planned.selectedAnchors) {
        this.pendingSuppression.trySuppress(rt.dungeonId, a.referenceFormDesc);
      }

      const spawnMode =
        this.spawnModeByDungeon.get(rt.dungeonId) ?? "fill_all";
      rt.spawnMode = spawnMode;
      if (spawnMode === "progressive") {
        const cfg =
          this.progressiveCfgByDungeon.get(rt.dungeonId) ||
          defaultProgressiveSpawnConfig();
        this.recoveryByDungeon.set(
          rt.dungeonId,
          defaultMobRecoveryConfig(cfg.recovery),
        );
        rt.progressive = {
          config: cfg,
          planned: this.buildPlannedMobs(planned.runPlan),
        };
        this.emit({
          event: "dungeon_progressive_plan",
          dungeonId: rt.dungeonId,
          generation: rt.generation,
          difficulty: rt.difficulty ?? null,
          presetId: rt.presetId,
          anchorCount: planned.runPlan.anchorCount,
          targetMobCount: planned.runPlan.totalMobs,
          maxActiveMobs: cfg.maxActiveMobs,
        });
      }
    }

    const spawnMode = rt.spawnMode ?? "fill_all";
    const lazy = this.lazySpawnByDungeon.get(rt.dungeonId) === true;

    if (spawnMode === "progressive") {
      if (lazy) {
        rt.pendingSpawn = true;
        rt.state = "ACTIVE";
        rt.startedAt = this.clock.now();
        this.emit({
          event: "dungeon_reset_completed",
          dungeonId: rt.dungeonId,
          generation: rt.generation,
          mode: "preset",
          spawnMode,
          presetId: rt.presetId,
          difficulty: rt.difficulty,
          mobCount: 0,
          pendingSpawn: true,
        });
        return;
      }
      this.evaluateProgressiveSpawn(rt, { force: true });
      if (rt.state === "INVALID") return;
      rt.state = "ACTIVE";
      rt.startedAt = this.clock.now();
      this.emit({
        event: "dungeon_reset_completed",
        dungeonId: rt.dungeonId,
        generation: rt.generation,
        mode: "preset",
        spawnMode,
        presetId: rt.presetId,
        difficulty: rt.difficulty,
        mobCount: rt.runMobs.length,
      });
      this.emit({
        event: "dungeon_active",
        dungeonId: rt.dungeonId,
        generation: rt.generation,
        mode: "preset",
        spawnMode,
        preset: rt.presetId,
        difficulty: rt.difficulty,
        mobCount: rt.runMobs.length,
        targetMobCount: rt.runPlan?.totalMobs ?? null,
      });
      return;
    }

    const spawned = this.spawnPresetGeneration(rt);
    if (!spawned.ok) {
      rt.state = "INVALID";
      rt.invalidReason = spawned.reason;
      this.emit({
        event: "dungeon_invalid",
        level: "ERROR",
        dungeonId: rt.dungeonId,
        reason: spawned.reason,
      });
      return;
    }

    rt.state = "ACTIVE";
    rt.startedAt = this.clock.now();
    this.emit({
      event: "dungeon_reset_completed",
      dungeonId: rt.dungeonId,
      generation: rt.generation,
      mode: "preset",
      presetId: rt.presetId,
      difficulty: rt.difficulty,
      mobCount: rt.runMobs.length,
    });
    this.emit({
      event: "dungeon_active",
      dungeonId: rt.dungeonId,
      generation: rt.generation,
      mode: "preset",
      preset: rt.presetId,
      difficulty: rt.difficulty,
      mobCount: rt.runMobs.length,
    });
  }

  private beginLegacyReset(
    rt: GlobalDungeonRuntime,
    previousGeneration: number,
  ): void {
    let containerFail = false;
    for (const rec of this.baselines.listForDungeon(rt.dungeonId)) {
      if (rec.status !== "OK") continue;
      try {
        const ok = this.baselines.restore(this.mp, rec.containerId);
        this.emit({
          event: "dungeon_container_reset",
          dungeonId: rt.dungeonId,
          containerId: rec.containerId,
          ok,
          kind: rec.kind,
        });
        if (!ok) containerFail = true;
      } catch (err) {
        containerFail = true;
        this.emit({
          event: "dungeon_container_reset",
          level: "ERROR",
          dungeonId: rt.dungeonId,
          containerId: rec.containerId,
          ok: false,
          error: String(err),
        });
      }
    }

    let mobFail = false;
    rt.aliveFormIds = [];
    for (const formId of rt.requiredFormIds) {
      if (!isActorDead(this.mp, formId)) {
        rt.aliveFormIds.push(formId);
        continue;
      }
      const result = tryResetVanillaActor(this.mp, formId);
      this.emit({
        event: "dungeon_mobs_reset",
        dungeonId: rt.dungeonId,
        formId,
        ok: result.ok,
        method: result.method,
        error: result.error,
      });
      if (result.ok) {
        rt.aliveFormIds.push(formId);
      } else {
        mobFail = true;
      }
    }

    if (containerFail || mobFail) {
      rt.state = "INVALID";
      rt.invalidReason = containerFail
        ? "container_reset_failed"
        : "mob_reset_failed";
      this.emit({
        event: "dungeon_invalid",
        level: "ERROR",
        dungeonId: rt.dungeonId,
        reason: rt.invalidReason,
      });
      return;
    }

    rt.generation = previousGeneration + 1;
    rt.rewardSeed = undefined;
    rt.rewardGeneratedGeneration = undefined;
    rt.awaitingRewardContainers = false;
    rt.clearedAt = undefined;
    rt.resetAt = undefined;
    rt.deathGeneration = {};
    rt.resettingStarted = false;
    rt.resetScheduledLogged = false;
    rt.waitingPlayersLogged = false;

    this.tryFinishLegacyReset(rt);
  }

  private tryFinishLegacyReset(rt: GlobalDungeonRuntime): void {
    if (rt.state !== "RESETTING") return;
    if (rt.mode !== "legacy") return;

    const allAlive = rt.requiredFormIds.every((id) =>
      rt.aliveFormIds.includes(id),
    );
    if (!allAlive) return;

    rt.state = "ACTIVE";
    rt.startedAt = this.clock.now();
    this.emit({
      event: "dungeon_reset_completed",
      dungeonId: rt.dungeonId,
      generation: rt.generation,
      mode: "legacy",
    });
    this.emit({
      event: "dungeon_active",
      dungeonId: rt.dungeonId,
      generation: rt.generation,
      mode: "legacy",
    });
  }

  private failClosed(
    dungeonId: string,
    reason: string,
    objectives: DungeonObjectiveActor[],
    stashes: DungeonStashBinding[],
    extra?: {
      cellDesc?: string;
      blockAll?: boolean;
      holdNativeRespawn?: boolean;
      reset?: DungeonResetConfig;
      mode?: DungeonMode;
    },
  ): GlobalDungeonRuntime {
    const rt = this.makeInvalid(dungeonId, reason);
    rt.objectives = objectives;
    rt.stashes = stashes;
    rt.requiredFormIds = objectives
      .filter((o) => o.required)
      .map((o) => o.runtimeFormId);
    rt.cellDesc = extra?.cellDesc;
    rt.blockAllContainersInCell = extra?.blockAll === true;
    rt.holdNativeRespawn = extra?.holdNativeRespawn !== false;
    rt.mode = extra?.mode || "legacy";
    if (extra?.reset) rt.reset = extra.reset;
    this.runtimes.set(dungeonId, rt);
    this.lootAccess.configureDungeon(dungeonId, {
      cellDesc: extra?.cellDesc,
      blockAllContainersInCell: extra?.blockAll,
      stashIds: stashes.map((s) => s.referenceId),
    });
    this.indexObjectives(dungeonId, objectives);
    this.emit({
      event: "dungeon_invalid",
      level: "ERROR",
      dungeonId,
      reason,
      mode: rt.mode,
    });
    return rt;
  }

  private makeInvalid(dungeonId: string, reason: string): GlobalDungeonRuntime {
    return {
      dungeonId,
      generation: 0,
      state: "INVALID",
      startedAt: this.clock.now(),
      invalidReason: reason,
      blockAllContainersInCell: false,
      holdNativeRespawn: true,
      reset: { delaySeconds: 120, requireEmptyCell: true },
      mode: "legacy",
      runMobs: [],
      closedGenerations: [],
      objectives: [],
      stashes: [],
      requiredFormIds: [],
      aliveFormIds: [],
      deathGeneration: {},
    };
  }

  private indexObjectives(
    dungeonId: string,
    objectives: DungeonObjectiveActor[],
  ): void {
    for (const o of objectives) {
      this.formToDungeon.set(o.runtimeFormId, dungeonId);
    }
  }

  private persistStashBaselines(): void {
    if (!this.stateDir) return;
    try {
      fs.mkdirSync(this.stateDir, { recursive: true });
      const file = path.join(this.stateDir, "stash-baselines.json");
      fs.writeFileSync(
        file,
        JSON.stringify({ baselines: this.baselines.exportStashBaselines() }, null, 2),
        "utf8",
      );
    } catch (err) {
      this.emit({
        event: "dungeon_baseline_persist_error",
        level: "WARN",
        error: String(err),
      });
    }
  }

  private loadPersistedBaselines(): void {
    if (!this.stateDir) return;
    const file = path.join(this.stateDir, "stash-baselines.json");
    try {
      if (!fs.existsSync(file)) return;
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      const rows = Array.isArray(raw?.baselines) ? raw.baselines : [];
      this.baselines.importStashBaselines(rows);
      this.emit({
        event: "dungeon_baseline_loaded",
        count: rows.length,
      });
    } catch (err) {
      this.emit({
        event: "dungeon_baseline_load_error",
        level: "WARN",
        error: String(err),
      });
    }
  }

  private emit(payload: Record<string, unknown>): void {
    this.log(JSON.stringify({ ts: this.clock.now(), ...payload }));
  }
}
