import * as fs from "node:fs";
import * as path from "node:path";
import { selectAnchorsForPreset } from "./AnchorSelection";
import type { CatalogAnchor, DungeonCombatApi } from "./catalogTypes";
import { DungeonCatalog } from "./DungeonCatalog";
import { DungeonContainerBaselineRegistry } from "./DungeonContainerBaselineRegistry";
import { DungeonLootAccess } from "./DungeonLootAccess";
import { DungeonMobRegistry } from "./DungeonMobRegistry";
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
  DungeonStashBinding,
  AutoPresetConfig,
  GlobalDungeonRuntime,
  SkyMpDungeonApi,
} from "./types";
import { dungeonIdFromCell } from "./configLoader";
import type { DifficultyDef, RandomDungeonPreset } from "./RandomPresetSelector";
import { RandomPresetSelector } from "./RandomPresetSelector";
import type { RandomSource } from "./rng";
import { MathRandom, SeededRandom } from "./rng";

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
  /** Injectable RNG (defaults to MathRandom). */
  random?: RandomSource;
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
  private readonly random: RandomSource;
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
    this.random = options.random ?? new MathRandom();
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
    const minAnchors = auto.minAnchors ?? (auto.fillAllAnchors !== false ? 1 : 6);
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
        fillAllAnchors:
          auto.presetSelection?.mode === "random"
            ? auto.fillAllAnchors === true
            : auto.fillAllAnchors !== false,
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
      fillAllAnchors:
        auto.presetSelection?.mode === "random"
          ? auto.fillAllAnchors === true
          : auto.fillAllAnchors !== false,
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
      fillAllAnchors: config.fillAllAnchors === true,
      lastPresetId: undefined,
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

    const { preset, selectedAnchors, plan, difficulty, selectionSeed } = planned;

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

    this.presetCellAnchors.set(config.dungeonId, allAnchors);
    this.presetAnchors.set(config.dungeonId, selectedAnchors);
    this.presetTemplateSeq.set(
      config.dungeonId,
      plan.map((p) => p.templateId),
    );
    this.presetMobPlan.set(config.dungeonId, plan);

    const lazy = config.lazySpawn === true;
    const fillAll = config.fillAllAnchors === true;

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
   * Choose preset + anchors + mob plan for a generation (fixed or random).
   */
  private planPresetGeneration(args: {
    dungeonId: string;
    selectionMode: "fixed" | "random";
    fixedPresetId?: string;
    allAnchors: CatalogAnchor[];
    fillAllAnchors: boolean;
    lastPresetId?: string;
  }):
    | {
        ok: true;
        preset: { id: string; groups: Array<{ templateId: string; count: number; tier?: "NORMAL" | "ELITE" | "BOSS" }> };
        selectedAnchors: CatalogAnchor[];
        plan: Array<{ templateId: string; tier?: "NORMAL" | "ELITE" | "BOSS" }>;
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
      this.emit({
        event: "dungeon_preset_selected",
        dungeonId: args.dungeonId,
        generation: undefined,
        anchorCount: args.allAnchors.length,
        presetId: picked.preset.id,
        difficulty: picked.difficulty,
        selectionSeed,
        lastPresetId: args.lastPresetId ?? null,
      });
    }

    if (!presetId) return { ok: false, reason: "preset_missing" };

    let preset;
    try {
      preset = this.presets.requirePreset(presetId);
    } catch {
      return { ok: false, reason: `preset_not_found:${presetId}` };
    }

    const missingTemplates = this.presets.validatePresetTemplates(preset);
    if (missingTemplates.length) {
      return {
        ok: false,
        reason: `templates_missing:${missingTemplates.join(",")}`,
      };
    }

    let selectedAnchors: CatalogAnchor[];
    let plan: Array<{ templateId: string; tier?: "NORMAL" | "ELITE" | "BOSS" }>;
    if (args.fillAllAnchors) {
      selectedAnchors = args.allAnchors;
      const ids = this.presets.expandFillAllAnchors(preset, selectedAnchors.length);
      plan = ids.map((templateId) => ({ templateId }));
    } else {
      plan = this.presets.expandPresetPlan(preset);
      const selection = selectAnchorsForPreset(args.allAnchors, plan.length);
      if (!selection.ok) {
        return { ok: false, reason: selection.reason };
      }
      selectedAnchors = selection.selected;
    }

    if (difficulty == null && preset.difficulty != null) {
      difficulty = preset.difficulty;
    }

    return {
      ok: true,
      preset,
      selectedAnchors,
      plan,
      difficulty,
      selectionSeed,
    };
  }

  private spawnPresetGeneration(
    rt: GlobalDungeonRuntime,
  ): { ok: true } | { ok: false; reason: string } {
    if (!this.presets) {
      return { ok: false, reason: "presets_unavailable" };
    }
    const anchors = this.presetAnchors.get(rt.dungeonId);
    const templateIds = this.presetTemplateSeq.get(rt.dungeonId);
    if (!anchors || !templateIds || !rt.cellDesc) {
      return { ok: false, reason: "preset_spawn_context_missing" };
    }

    // Re-attempt suppression each generation (still best-effort)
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
      // Cleanup partial spawn
      this.spawner.cleanupMobs(result.spawned.map((m) => m.formId));
      for (const m of result.spawned) {
        this.mobRegistry.delete(m.formId);
      }
      rt.runMobs = [];
      rt.requiredFormIds = [];
      rt.aliveFormIds = [];
      return { ok: false, reason: result.reason };
    }

    const mobs: DungeonRunMobState[] = result.mobs.map((m, i) => ({
      formId: m.formId,
      templateId: m.templateId,
      anchorReference: m.anchorReference,
      generation: rt.generation,
      dead: false,
      baseFormDesc: m.baseFormDesc,
      tier: this.presetMobPlan.get(rt.dungeonId)?.[i]?.tier,
    }));

    for (const m of mobs) {
      this.mobRegistry.register(m.formId, {
        dungeonId: rt.dungeonId,
        generation: m.generation,
        templateId: m.templateId,
      });
    }

    rt.runMobs = mobs;
    rt.requiredFormIds = mobs.map((m) => m.formId);
    rt.aliveFormIds = mobs.map((m) => m.formId);
    rt.deathGeneration = {};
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

    // Late event from previous generation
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

    // Idempotent: already dead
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

    if (rt.runMobs.every((m) => m.dead || m.generation !== rt.generation)) {
      // Only current generation mobs
      const current = rt.runMobs.filter((m) => m.generation === rt.generation);
      if (current.length > 0 && current.every((m) => m.dead)) {
        this.clearDungeon(rt);
      }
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
    if (state === "ACTIVE" || state === "RESETTING" || state === "INVALID") {
      if (state === "ACTIVE") {
        this.baselines.captureIfNeeded(this.mp, dungeonId, containerId, kind);
        if (kind === "stash") this.persistStashBaselines();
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
    } else if (rt.aliveFormIds.length !== 0) {
      return;
    }

    const now = this.clock.now();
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
    });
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
    rt.clearedAt = undefined;
    rt.resetAt = undefined;
    rt.resettingStarted = false;
    rt.resetScheduledLogged = false;
    rt.waitingPlayersLogged = false;
    rt.runMobs = [];
    rt.requiredFormIds = [];
    rt.aliveFormIds = [];
    rt.deathGeneration = {};

    // Random mode: roll a new preset for this generation (anti-repeat via lastPresetId).
    if (rt.presetSelectionMode === "random") {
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
      const planned = this.planPresetGeneration({
        dungeonId: rt.dungeonId,
        selectionMode: "random",
        allAnchors,
        fillAllAnchors: false,
        lastPresetId: rt.lastPresetId,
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
      this.emit({
        event: "dungeon_preset_selected",
        dungeonId: rt.dungeonId,
        generation: rt.generation,
        anchorCount: allAnchors.length,
        presetId: planned.preset.id,
        difficulty: planned.difficulty,
        selectionSeed: planned.selectionSeed,
        lastPresetId: rt.lastPresetId ?? null,
      });
      rt.presetId = planned.preset.id;
      rt.difficulty = planned.difficulty;
      rt.selectionSeed = planned.selectionSeed;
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
    });
    this.emit({
      event: "dungeon_active",
      dungeonId: rt.dungeonId,
      generation: rt.generation,
      mode: "preset",
      preset: rt.presetId,
      difficulty: rt.difficulty,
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
