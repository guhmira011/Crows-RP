export type DungeonState =
  | "ACTIVE"
  | "CLEARED"
  | "RESETTING"
  | "INVALID";

export type ObjectiveSource = "VANILLA" | "CROWS";

export type BaselineStatus = "OK" | "UNKNOWN" | "MISSING";

export interface DungeonActorConfig {
  id: string;
  /** Reference FormDesc (ACHR), e.g. "10ebaf:skyrim.esm" */
  reference: string;
  /** Default true. Required refs fail-closed at boot. */
  required?: boolean;
}

export interface DungeonStashConfig {
  stashId: string;
  /** CONT REFR FormDesc */
  reference: string;
  /** Default true. Required stashes fail-closed at boot when listed. */
  required?: boolean;
}

export interface DungeonResetConfig {
  /** Seconds after CLEARED before reset may start. */
  delaySeconds: number;
  /** If true, wait until no players remain in dungeon cell. Default true. */
  requireEmptyCell: boolean;
}

export type DungeonMode = "legacy" | "preset";

export interface AnchorSelectionConfig {
  /** V1: first N catalog anchors for N preset mobs. */
  mode: "catalog-order";
}

export type PresetSelectionMode = "fixed" | "random";

export interface PresetSelectionConfig {
  /** fixed = config.preset; random = RandomPresetSelector per generation */
  mode: PresetSelectionMode;
}

/** fill_all = materialize entire runPlan at once; progressive = capped concurrent. */
export type SpawnMode = "fill_all" | "progressive";

export interface ProgressiveSpawnConfig {
  /** Max alive materialised mobs at once. Default 6. */
  maxActiveMobs: number;
  /** Prefer not spawning closer than this (game units). Default 800. */
  minSpawnDistance: number;
  /** Prefer not spawning farther than this until fallback. Default 5000. */
  maxSpawnDistance: number;
  /** Throttle progressive evaluation (ms). Default 750. */
  spawnCheckMs: number;
  /** Disable corpses after this many seconds. Default 10. */
  corpseCleanupDelaySeconds: number;
  /** Retries per planned anchor before FAIL CLOSED. Default 2. */
  maxSpawnRetries: number;
  /** Void + host recovery (see DungeonMobRecovery). */
  recovery?: Partial<import("./DungeonMobRecovery").MobRecoveryConfig>;
}

export type PlannedMobStatus = "PENDING" | "SPAWNED" | "DONE" | "FAILED";

/** Planned slot — not yet an MpActor until SPAWNED. */
export interface PlannedDungeonMob {
  slot: number;
  templateId: string;
  tier?: "NORMAL" | "ELITE" | "BOSS";
  rank?: number;
  anchorReference: string;
  status: PlannedMobStatus;
  spawnRetries: number;
  formId?: number;
  /** Wall-clock ms when corpse should be disabled (ticker-driven). */
  cleanupAt?: number;
}

export interface ProgressiveRunState {
  config: ProgressiveSpawnConfig;
  planned: PlannedDungeonMob[];
  lastEvalAt?: number;
  lastSummaryKey?: string;
}

export interface AutoPresetConfig {
  /** Register every catalog CELL that has enough anchors. */
  enabled: boolean;
  /** Preset id when presetSelection.mode=fixed (or legacy default). */
  preset?: string;
  /** Selection mode for each CELL / generation. Default fixed when preset set. */
  presetSelection?: PresetSelectionConfig;
  /**
   * Ignore preset group counts: place one mob on every catalog anchor.
   * Random/theme mode always fills all anchors; this flag mainly affects
   * legacy fixed presets with groups.
   */
  fillAllAnchors?: boolean;
  /** Minimum catalog anchors required. Default 2 for random, 1 when fillAllAnchors. */
  minAnchors?: number;
  blockAllContainersInCell?: boolean;
  holdNativeRespawn?: boolean;
  reset?: Partial<DungeonResetConfig>;
  /**
   * Spawn only when a player enters the CELL (required for all-catalog).
   * Default true when autoPreset is used.
   */
  lazySpawn?: boolean;
  /** Default spawn mode for auto-registered dungeons. Default fill_all. */
  spawnMode?: SpawnMode;
  progressiveSpawn?: Partial<ProgressiveSpawnConfig>;
}

export interface DungeonConfig {
  dungeonId: string;
  enabled: boolean;
  /**
   * legacy = actors[] vanilla ACHR objectives (default when actors present).
   * preset = catalog CELL + preset templates (no manual ACHR list).
   */
  mode?: DungeonMode;
  objective: { type: "CLEAR_ALL" };
  /** @deprecated prefer reset.delaySeconds */
  resetSeconds?: number;
  reset?: Partial<DungeonResetConfig>;
  /** Cell FormDesc for presence + blockAllContainersInCell */
  cell?: string;
  /** Preset id under config/dungeons/presets/ (mode=preset, fixed selection). */
  preset?: string;
  /** fixed | random — default fixed when preset is set. */
  presetSelection?: PresetSelectionConfig;
  /** V1: catalog-order only. */
  anchorSelection?: AnchorSelectionConfig;
  /** Protect every CONT whose worldOrCellDesc matches cell */
  blockAllContainersInCell?: boolean;
  /** Hold native RespawnWithDelay via onDeath return false. Default true. */
  holdNativeRespawn?: boolean;
  /** Legacy mode only. Ignored when mode=preset. */
  actors: DungeonActorConfig[];
  stashes: DungeonStashConfig[];
  /** Reserved for future encounter ids — V1 uses actors[] */
  requiredEncounters?: string[];
  /** Internal/auto: defer mp.place until player enters cell. */
  lazySpawn?: boolean;
  /** Ignore preset counts — one mob per catalog anchor (primary template). */
  fillAllAnchors?: boolean;
  /** fill_all (default) | progressive */
  spawnMode?: SpawnMode;
  progressiveSpawn?: Partial<ProgressiveSpawnConfig>;
  /**
   * Catalog ACHR refs excluded from spawn planning (still vanilla-suppressed).
   * Use for quest/boss ACHRs that break progressive replication (e.g. MS08 Kematu).
   */
  excludeAnchorRefs?: string[];
}

export interface DungeonsFileConfig {
  dungeons: DungeonConfig[];
  /** Expand catalog cells into preset dungeons (all interiors with enough anchors). */
  autoPreset?: AutoPresetConfig;
  /**
   * Per-dungeonId overrides merged onto auto-registered configs
   * (e.g. auto_swindlersden01 → progressive pilot).
   */
  dungeonOverrides?: Record<
    string,
    Partial<
      Pick<
        DungeonConfig,
        | "spawnMode"
        | "progressiveSpawn"
        | "lazySpawn"
        | "enabled"
        | "excludeAnchorRefs"
      >
    >
  >;
}

export interface DungeonObjectiveActor {
  id: string;
  referenceDesc: string;
  runtimeFormId: number;
  source: ObjectiveSource;
  required: boolean;
}

export interface DungeonStashBinding {
  stashId: string;
  referenceDesc: string;
  referenceId: number;
  required: boolean;
}

/** Any CONT belonging to a protected dungeon cell (lazy-discovered). */
export interface DungeonContainerBinding {
  containerId: number;
  dungeonId: string;
  kind: "stash" | "cell";
  baselineStatus: BaselineStatus;
}

export interface DungeonRunMobState {
  formId: number;
  templateId: string;
  anchorReference: string;
  generation: number;
  dead: boolean;
  baseFormDesc?: string;
  tier?: "NORMAL" | "ELITE" | "BOSS";
  rank?: number;
}

/** Planned fill-all composition for current generation (1 mob per anchor). */
export interface DungeonRunPlanState {
  totalMobs: number;
  anchorCount: number;
  mobs: Array<{
    templateId: string;
    tier?: "NORMAL" | "ELITE" | "BOSS";
    rank?: number;
    anchorReference: string;
    anchorSlot: number;
  }>;
}

export interface GlobalDungeonRuntime {
  dungeonId: string;
  generation: number;
  state: DungeonState;
  startedAt: number;
  clearedAt?: number;
  resetAt?: number;
  resetScheduledLogged?: boolean;
  waitingPlayersLogged?: boolean;
  invalidReason?: string;
  cellDesc?: string;
  blockAllContainersInCell: boolean;
  holdNativeRespawn: boolean;
  reset: DungeonResetConfig;
  mode: DungeonMode;
  presetId?: string;
  /** Random selection difficulty for current generation. */
  difficulty?: 1 | 2 | 3 | 4 | 5;
  /** Previous generation preset (anti-repeat). */
  lastPresetId?: string;
  /** DEBUG seed used for current selection (server-side). */
  selectionSeed?: number;
  /** Seed used for dungeon reward generation (server-side). */
  rewardSeed?: number;
  /**
   * Generation for which rewards were already generated.
   * Runtime idempotency only — NOT restart-safe without extra persistence.
   */
  rewardGeneratedGeneration?: number;
  /**
   * All mobs cleared but no CONT known yet — stay ACTIVE (locked) until
   * spatial/Activate discovery finds containers, then generate + CLEARED.
   */
  awaitingRewardContainers?: boolean;
  presetSelectionMode?: PresetSelectionMode;
  /** Catalog anchors selected for current spawn (preset). */
  selectedAnchorRefs?: string[];
  /** Fill-all mob plan for current generation. */
  runPlan?: DungeonRunPlanState;
  /** Dynamic Crows mobs for preset mode (current generation). */
  runMobs: DungeonRunMobState[];
  /** Closed generations (ignore late deaths). */
  closedGenerations: number[];
  objectives: DungeonObjectiveActor[];
  stashes: DungeonStashBinding[];
  requiredFormIds: number[];
  aliveFormIds: number[];
  /** formId → generation when death was counted (idempotency / late events) */
  deathGeneration: Record<number, number>;
  resettingStarted?: boolean;
  /**
   * Preset lazy spawn: registered ACTIVE but mobs not placed until a player
   * enters the CELL (avoids spawning hundreds of packs at boot).
   */
  pendingSpawn?: boolean;
  /** Materialization mode for this dungeon. Default fill_all. */
  spawnMode?: SpawnMode;
  /** Progressive materialization state (only when spawnMode=progressive). */
  progressive?: ProgressiveRunState;
}

export interface DungeonLootAccessApi {
  /** Explicit stash OR protected cell CONT. */
  isDungeonContainer(referenceId: number, worldOrCellDesc?: string | null): boolean;
  /** @deprecated alias of isDungeonContainer for stash-only callers */
  isDungeonStash(referenceId: number): boolean;
  canActivateStash(referenceId: number, playerId: number): boolean;
  canTakeFromStash(referenceId: number, playerId: number): boolean;
  canPutInStash(referenceId: number, playerId: number): boolean;
  canActivateContainer(
    referenceId: number,
    playerId: number,
    worldOrCellDesc?: string | null,
  ): boolean;
  canTakeFromContainer(
    referenceId: number,
    playerId: number,
    worldOrCellDesc?: string | null,
  ): boolean;
  canPutInContainer(
    referenceId: number,
    playerId: number,
    worldOrCellDesc?: string | null,
  ): boolean;
  getBlockedMessage(
    referenceId: number,
    worldOrCellDesc?: string | null,
  ): string | undefined;
  /**
   * Lazy discovery during ACTIVE Activate deny path — captures baseline if new.
   * Returns true if this is a protected dungeon container.
   */
  observeContainer(
    referenceId: number,
    worldOrCellDesc?: string | null,
    baseRecordType?: string | null,
  ): boolean;
  getContainerContext?(
    referenceId: number,
    worldOrCellDesc?: string | null,
  ): { dungeonId: string; generation: number; state: string } | null;
}

export interface SkyMpDungeonApi {
  get?: (formId: number, propertyName: string) => unknown;
  set?: (formId: number, propertyName: string, value: unknown) => void;
  place?: (baseFormId: number) => number;
  getIdFromDesc?: (desc: string) => number;
  getDescFromId?: (formId: number) => string;
  getUserByActor?: (actorFormId: number) => number;
  lookupEspmRecordById?: (globalRecordId: number) => {
    record?: { type?: string };
  };
  /** Optional native respawn if engine exposes it. */
  respawn?: (formId: number) => void;
  onDeath?: ((actorId: number, killerId: number) => boolean | void) | null;
  onRespawn?: ((actorId: number) => boolean | void) | null;
  onActivate?: ((target: number, caster: number) => boolean | void) | null;
  onTakeItem?:
    | ((
        source: number,
        actor: number,
        baseId: number,
        count: number,
      ) => boolean | void)
    | null;
  onPutItem?:
    | ((
        target: number,
        actor: number,
        baseId: number,
        count: number,
      ) => boolean | void)
    | null;
}

export interface InventorySnapshot {
  entries: Array<Record<string, unknown>>;
}

export interface Clock {
  now(): number;
}
