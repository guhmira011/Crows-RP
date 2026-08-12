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
  SkyMpDungeonApi,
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
  private readonly spawner: PresetDungeonSpawner;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  /** Cached anchors per dungeon for respawn. */
  private readonly presetAnchors = new Map<string, CatalogAnchor[]>();
  private readonly presetTemplateSeq = new Map<string, string[]>();
  private readonly presetMobPlan = new Map<
    string,
    Array<{ templateId: string; tier?: "NORMAL" | "ELITE" | "BOSS" }>
  >();
  /** Fixed catalog anchors for the CELL (full list) — re-sliced per generation. */
  private readonly presetCellAnchors = new Map<string, CatalogAnchor[]>();
  /** Whether the dungeon was registered with fillAllAnchors. */
  private readonly fillAllByDungeon = new Map<string, boolean>();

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
   * Disable a vanilla NPC discovered inside an ACTIVE/CLEARED preset dungeon cell.
   * Catalog anchors are suppressed at register; this catches leftovers / re-enabled ACHRs.
   */
  suppressVanillaInDungeonCell(
    formId: number,
    cellDesc: string,
    referenceFormDesc?: string,
  ): boolean {
    const want = normalizeFormDesc(cellDesc);
    const id = Number(formId);
    if (!want || !Number.isFinite(id) || id <= 0) return false;
    if (this.mobRegistry.get(id)) return false;

    for (const rt of this.runtimes.values()) {
      if (rt.mode !== "preset") continue;
      if (rt.state !== "ACTIVE" && rt.state !== "CLEARED") continue;
      if (normalizeFormDesc(rt.cellDesc || "") !== want) continue;
      const ok = this.pendingSuppression.suppressFormId(
        rt.dungeonId,
        id,
        referenceFormDesc,
      );
      if (ok) {
        this.emit({
          event: "dungeon_extra_vanilla_suppressed",
          dungeonId: rt.dungeonId,
          formId: id,
          reference: referenceFormDesc,
          cell: rt.cellDesc,
        });
      }
      return ok;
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

      const cfg: DungeonConfig = {
        dungeonId,
        enabled: true,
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
        lazySpawn: auto.lazySpawn !== false,
        fillAllAnchors: true,
      };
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
      this.pendingSuppression.flushPending(rt.dungeonId);
      if (rt.state === "ACTIVE" || rt.state === "CLEARED") {
        this.pendingSuppression.reinforce(rt.dungeonId);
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
    const anchors = this.presetAnchors.get(rt.dungeonId) || [];
    for (const a of anchors) {
      this.pendingSuppression.trySuppress(rt.dungeonId, a.referenceFormDesc);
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
    this.emit({
      event: "dungeon_active",
      dungeonId: rt.dungeonId,
      generation: rt.generation,
      mode: "preset",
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
    const allAnchors = catalogCell.anchors || [];
    if (allAnchors.length < 1) {
      return this.failClosed(
        config.dungeonId,
        "no_catalog_anchors",
        [],
        stashes,
        { cellDesc, blockAll, holdNativeRespawn, reset, mode: "preset" },
      );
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

    this.presetCellAnchors.set(config.dungeonId, allAnchors);
    this.fillAllByDungeon.set(config.dungeonId, fillAll);
    this.presetAnchors.set(config.dungeonId, selectedAnchors);
    this.presetTemplateSeq.set(
      config.dungeonId,
      plan.map((p) => p.templateId),
    );
    this.presetMobPlan.set(config.dungeonId, plan);

    // Best-effort vanilla suppression at register (also re-tried on lazy spawn).
    for (const a of selectedAnchors) {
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
    };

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
        blockAllContainersInCell: blockAll,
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

    for (const a of anchors) {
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
    }

    rt.runMobs = mobs;
    rt.deathGeneration = {};
    rt.requiredFormIds = rt.runMobs.map((m) => m.formId);
    rt.aliveFormIds = rt.runMobs.filter((m) => !m.dead).map((m) => m.formId);
    rt.selectedAnchorRefs = anchors.map((a) =>
      normalizeFormDesc(a.referenceFormDesc),
    );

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

    const current = rt.runMobs.filter((m) => m.generation === rt.generation);
    if (!current.length || !current.every((m) => m.dead)) {
      return;
    }

    this.clearDungeon(rt);
  }

  /**
   * Some placed actors die without a reliable onDeath callback.
   * Poll isDead on ACTIVE run mobs so CLEAR is not stuck forever.
   */
  private reconcilePresetDeaths(rt: GlobalDungeonRuntime): void {
    if (rt.state !== "ACTIVE" || rt.mode !== "preset") return;
    if (rt.pendingSpawn) return;

    for (const mob of rt.runMobs) {
      if (mob.generation !== rt.generation || mob.dead) continue;
      if (!isActorDead(this.mp, mob.formId)) continue;

      this.emit({
        event: "dungeon_death_reconciled",
        level: "WARN",
        dungeonId: rt.dungeonId,
        generation: rt.generation,
        formId: mob.formId,
        templateId: mob.templateId,
        reason: "isDead_without_onDeath",
      });
      this.onPresetMobDeath(mob.formId, rt.dungeonId, 0);
    }
  }

  private async reportPresetXp(
    rt: GlobalDungeonRuntime,
    mob: DungeonRunMobState,
    killerId: number,
  ): Promise<void> {
    if (!this.combatApi) return;
    const characterId = this.resolveKillerCharacterId(killerId);
    if (!characterId) {
      this.emit({
        event: "dungeon_preset_xp_skipped",
        dungeonId: rt.dungeonId,
        formId: mob.formId,
        reason: "no_resolvable_killer",
      });
      return;
    }
    const spawnId = `dungeon:${rt.dungeonId}:${mob.anchorReference}:g${mob.generation}`;
    try {
      await this.combatApi.reportKill({
        spawnId,
        killerCharacterId: characterId,
        templateId: mob.templateId,
        referenceFormDesc: mob.anchorReference,
        baseFormDesc: mob.baseFormDesc,
        cellDesc: rt.cellDesc,
        killerActorFormId: killerId || undefined,
        encounterId: rt.presetId
          ? `dungeon_preset:${rt.presetId}:d${rt.difficulty ?? 0}:t${mob.tier || "NORMAL"}`
          : undefined,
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
    // Player actors in SkyMP are typically 0xff000000+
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
          this.clearDungeon(rt);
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
      const current = rt.runMobs.filter((m) => m.generation === rt.generation);
      if (!current.length || !current.every((m) => m.dead)) return;
      if (rt.runPlan && current.length < rt.runPlan.totalMobs) return;
    } else if (rt.aliveFormIds.length !== 0) {
      return;
    }

    // Rewards MUST be written while containers are still locked (ACTIVE).
    const reward = this.generateAndApplyRewards(rt);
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

      // REPLACE inventory with reward entries (baseline kept separately for RESET).
      for (const cr of generated.containerRewards) {
        writeInventory(this.mp.set, cr.containerId, {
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
