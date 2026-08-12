/**
 * Observa NPCs vanilla carregados pelo SkyMP (npcEnabled).
 * NÃO chama mp.place — apenas discovery + death/respawn → Combat XP.
 */
import type { CombatApiClient } from "../CombatApi";
import type { ResolveCharacterId } from "../EncounterManager";
import type { Clock, WorldAdapter } from "../types";

export type VanillaNpcLog = (message: string) => void;

export interface SkyMpVanillaApi {
  get?(formId: number, propertyName: string): unknown;
  set?(formId: number, propertyName: string, value: unknown): void;
  getDescFromId?(formId: number): string;
  getIdFromDesc?(formDesc: string): number;
  getUserByActor?(actorFormId: number): number;
  /** Native death event: (actorId, killerId) */
  onDeath?: ((actorId: number, killerId: number) => void) | null;
  /** Native respawn event: (actorId) */
  onRespawn?: ((actorId: number) => void) | null;
  on?(event: string, handler: (...args: unknown[]) => void): void;
}

export interface TrackedVanillaNpc {
  formId: number;
  referenceFormDesc: string;
  baseFormDesc: string;
  cellDesc: string;
  generation: number;
  deathReported: boolean;
  registered: boolean;
}

export interface VanillaNpcObserverOptions {
  mp: SkyMpVanillaApi;
  world: WorldAdapter;
  combatApi: CombatApiClient;
  resolveCharacterId?: ResolveCharacterId;
  clock?: Clock;
  log?: VanillaNpcLog;
  /** Intervalo para discovery via neighbors dos players (ms). */
  discoveryIntervalMs?: number;
  /**
   * Se definido, só observa actors nestas cells.
   * Vazio/undefined = qualquer interior (npcSettings já filtra exterior).
   */
  allowedCells?: string[];
}

function normalizeDesc(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function isPlayerFormId(formId: number): boolean {
  return formId >= 0xff000000;
}

/**
 * Camada Crows sobre NPCs nativos do SkyMP.
 *
 * Fluxo:
 * cell load (SkyMP) → MpActor → discovery (neighbors) → registerSpawn
 * → onDeath → reportKill → onRespawn → generation++
 */
export class VanillaNpcObserver {
  private readonly tracked = new Map<number, TrackedVanillaNpc>();
  private readonly log: VanillaNpcLog;
  private readonly discoveryIntervalMs: number;
  private readonly allowedCells: Set<string> | null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private prevOnDeath: SkyMpVanillaApi["onDeath"] = null;
  private prevOnRespawn: SkyMpVanillaApi["onRespawn"] = null;
  private started = false;

  constructor(private readonly options: VanillaNpcObserverOptions) {
    this.log = options.log ?? ((m) => console.log(m));
    this.discoveryIntervalMs = options.discoveryIntervalMs ?? 1000;
    this.allowedCells =
      options.allowedCells && options.allowedCells.length > 0
        ? new Set(options.allowedCells.map((c) => normalizeDesc(c)))
        : null;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.attachDeathRespawn();
    this.timer = setInterval(() => this.discoverNearPlayers(), this.discoveryIntervalMs);
    if (typeof this.timer === "object" && "unref" in this.timer) {
      (this.timer as NodeJS.Timeout).unref?.();
    }
    this.log("[VanillaNPC] observer started (native SkyMP NPCs — no mp.place)");
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.prevOnDeath !== undefined) {
      this.options.mp.onDeath = this.prevOnDeath ?? undefined;
    }
    if (this.prevOnRespawn !== undefined) {
      this.options.mp.onRespawn = this.prevOnRespawn ?? undefined;
    }
    this.started = false;
  }

  /** Test helper */
  getTracked(formId: number): TrackedVanillaNpc | undefined {
    return this.tracked.get(formId);
  }

  listTracked(): TrackedVanillaNpc[] {
    return [...this.tracked.values()];
  }

  /** Test/manual pump — discovery near players. */
  tickDiscovery(): void {
    this.discoverNearPlayers();
  }

  /** Test/manual: process death as if onDeath fired. */
  async handleDeath(actorId: number, killerId: number): Promise<void> {
    await this.onDeath(actorId, killerId);
  }

  async handleRespawn(actorId: number): Promise<void> {
    this.onRespawn(actorId);
  }

  private attachDeathRespawn(): void {
    const mp = this.options.mp;
    this.prevOnDeath = mp.onDeath ?? null;
    this.prevOnRespawn = mp.onRespawn ?? null;

    mp.onDeath = (actorId: number, killerId: number) => {
      try {
        this.prevOnDeath?.(actorId, killerId);
      } catch {
        // ignore previous handler errors
      }
      void this.onDeath(Number(actorId), Number(killerId));
    };

    mp.onRespawn = (actorId: number) => {
      try {
        this.prevOnRespawn?.(actorId);
      } catch {
        // ignore
      }
      this.onRespawn(Number(actorId));
    };
  }

  private discoverNearPlayers(): void {
    const mp = this.options.mp;
    if (!mp.get) return;

    for (const player of this.options.world.listOnlinePlayers()) {
      if (!player.online || !player.actorId) continue;
      let neighbors: number[] = [];
      try {
        const raw =
          (mp.get(player.actorId, "actorNeighbors") as number[] | undefined) ??
          (mp.get(player.actorId, "neighbors") as number[] | undefined);
        if (Array.isArray(raw)) neighbors = raw.map(Number);
      } catch {
        continue;
      }

      for (const formId of neighbors) {
        if (!formId || isPlayerFormId(formId)) continue;
        if (this.tracked.has(formId)) continue;
        this.tryDiscover(formId);
      }
    }
  }

  private tryDiscover(formId: number): void {
    const mp = this.options.mp;
    if (!mp.get) return;

    let type: string | undefined;
    let baseDesc: string | undefined;
    let cellDesc: string | undefined;
    let isDead: boolean | undefined;
    try {
      type = mp.get(formId, "type") as string | undefined;
      if (type !== "MpActor") return;
      baseDesc = normalizeDesc(mp.get(formId, "baseDesc"));
      cellDesc = normalizeDesc(mp.get(formId, "worldOrCellDesc"));
      isDead = mp.get(formId, "isDead") as boolean | undefined;
    } catch {
      return;
    }

    if (!baseDesc) return;
    if (this.allowedCells && cellDesc && !this.allowedCells.has(cellDesc)) {
      return;
    }

    const referenceFormDesc =
      normalizeDesc(mp.getDescFromId?.(formId)) || `${formId.toString(16)}`;

    const tracked: TrackedVanillaNpc = {
      formId,
      referenceFormDesc,
      baseFormDesc: baseDesc,
      cellDesc: cellDesc || "",
      generation: 1,
      deathReported: isDead === true,
      registered: false,
    };
    this.tracked.set(formId, tracked);

    this.log(
      `[VanillaNPC] actor discovered referenceForm=${referenceFormDesc} baseForm=${baseDesc} cell=${cellDesc} formId=0x${formId.toString(16)}`,
    );

    // If this CELL is a preset dungeon, disable vanilla leftovers (catalog + extras).
    let suppressedByDungeon = false;
    try {
      const handle = (globalThis as {
        __crowsDungeons?: {
          manager?: {
            suppressVanillaInDungeonCell?: (
              id: number,
              cell: string,
              ref?: string,
            ) => boolean;
          };
        };
      }).__crowsDungeons;
      suppressedByDungeon =
        handle?.manager?.suppressVanillaInDungeonCell?.(
          formId,
          cellDesc || "",
          referenceFormDesc,
        ) === true;
    } catch {
      // optional hook
    }

    // Do not feed Combat XP / hoster tracking for ACHRs the dungeon owns.
    if (suppressedByDungeon) {
      this.log(
        `[VanillaNPC] skipped combat register (dungeon-suppressed) referenceForm=${referenceFormDesc} formId=0x${formId.toString(16)}`,
      );
      return;
    }

    if (isDead !== true) {
      void this.registerSpawn(tracked);
    }
  }

  private spawnId(tracked: TrackedVanillaNpc): string {
    return `vanilla:${tracked.referenceFormDesc}:g${tracked.generation}`;
  }

  private async registerSpawn(tracked: TrackedVanillaNpc): Promise<void> {
    try {
      await this.options.combatApi.registerSpawn({
        spawnId: this.spawnId(tracked),
        level: 1,
        baseFormDesc: tracked.baseFormDesc,
        referenceFormDesc: tracked.referenceFormDesc,
        cellDesc: tracked.cellDesc,
      });
      tracked.registered = true;
      this.log(
        `[VanillaNPC] combat spawn registered spawnId=${this.spawnId(tracked)} referenceForm=${tracked.referenceFormDesc} baseForm=${tracked.baseFormDesc}`,
      );
    } catch (e) {
      this.log(`[VanillaNPC] registerSpawn failed formId=0x${tracked.formId.toString(16)}: ${e}`);
    }
  }

  private async onDeath(actorId: number, killerId: number): Promise<void> {
    if (!actorId || isPlayerFormId(actorId)) return;

    let tracked = this.tracked.get(actorId);
    if (!tracked) {
      this.tryDiscover(actorId);
      tracked = this.tracked.get(actorId);
    }
    if (!tracked) return;
    if (tracked.deathReported) {
      this.log(
        `[VanillaNPC] duplicate death ignored referenceForm=${tracked.referenceFormDesc} spawnId=${this.spawnId(tracked)}`,
      );
      return;
    }
    tracked.deathReported = true;

    this.log(
      `[VanillaNPC] death detected referenceForm=${tracked.referenceFormDesc} baseForm=${tracked.baseFormDesc} cell=${tracked.cellDesc} spawnId=${this.spawnId(tracked)} killerActor=0x${Number(killerId || 0).toString(16)}`,
    );

    const characterId = this.resolveKillerCharacterId(killerId, tracked);
    if (!characterId) {
      this.log(
        `[VanillaNPC] death without resolvable killer — XP skipped referenceForm=${tracked.referenceFormDesc}`,
      );
      return;
    }

    try {
      const result = await this.options.combatApi.reportKill({
        spawnId: this.spawnId(tracked),
        killerCharacterId: characterId,
        baseFormDesc: tracked.baseFormDesc,
        referenceFormDesc: tracked.referenceFormDesc,
        cellDesc: tracked.cellDesc,
        killerActorFormId: killerId || undefined,
      });
      if (result?.idempotentReplay) {
        this.log(
          `[VanillaNPC] duplicate death ignored spawnId=${this.spawnId(tracked)} characterId=${characterId}`,
        );
      } else {
        this.log(
          `[VanillaNPC] XP granted spawnId=${this.spawnId(tracked)} characterId=${characterId} xp=${result?.amount ?? 0} awarded=${result?.awarded ?? false} referenceForm=${tracked.referenceFormDesc}`,
        );
      }
    } catch (e) {
      this.log(`[VanillaNPC] reportKill failed spawnId=${this.spawnId(tracked)}: ${e}`);
    }
  }

  private onRespawn(actorId: number): void {
    if (!actorId || isPlayerFormId(actorId)) return;
    const tracked = this.tracked.get(actorId);
    if (!tracked) {
      this.tryDiscover(actorId);
      return;
    }
    tracked.generation += 1;
    tracked.deathReported = false;
    tracked.registered = false;
    this.log(
      `[VanillaNPC] respawn detected referenceForm=${tracked.referenceFormDesc} generation=${tracked.generation} formId=0x${actorId.toString(16)}`,
    );

    let suppressedByDungeon = false;
    try {
      const handle = (globalThis as {
        __crowsDungeons?: {
          manager?: {
            suppressVanillaInDungeonCell?: (
              id: number,
              cell: string,
              ref?: string,
            ) => boolean;
          };
        };
      }).__crowsDungeons;
      suppressedByDungeon =
        handle?.manager?.suppressVanillaInDungeonCell?.(
          actorId,
          tracked.cellDesc || "",
          tracked.referenceFormDesc,
        ) === true;
    } catch {
      // optional
    }
    if (suppressedByDungeon) {
      this.log(
        `[VanillaNPC] skipped combat register after respawn (dungeon-suppressed) referenceForm=${tracked.referenceFormDesc}`,
      );
      return;
    }

    void this.registerSpawn(tracked);
  }

  /**
   * Killer:
   * 1) killerId do onDeath (SkyMP) se for player com characterId
   * 2) fallback: player online mais próximo do NPC
   * 3) senão: não concede
   */
  private resolveKillerCharacterId(
    killerActorId: number,
    tracked: TrackedVanillaNpc,
  ): string | undefined {
    const resolve = this.options.resolveCharacterId;
    const mp = this.options.mp;

    if (killerActorId && isPlayerFormId(killerActorId) && resolve && mp.getUserByActor) {
      try {
        const userId = mp.getUserByActor(killerActorId);
        if (typeof userId === "number" && userId >= 0) {
          const cid = resolve(userId);
          if (cid) return cid;
        }
      } catch {
        // fall through
      }
    }

    if (!resolve) return undefined;

    // Fallback heurístico (documentado): jogador online mais próximo
    let best: { userId: number; dist: number } | null = null;
    const pos = this.readPos(tracked.formId);
    for (const p of this.options.world.listOnlinePlayers()) {
      if (!p.online) continue;
      if (!pos) {
        const cid = resolve(p.userId);
        if (cid) return cid;
        continue;
      }
      const dx = p.position[0] - pos[0];
      const dy = p.position[1] - pos[1];
      const dz = p.position[2] - pos[2];
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (!best || dist < best.dist) best = { userId: p.userId, dist };
    }
    return best ? resolve(best.userId) : undefined;
  }

  private readPos(formId: number): [number, number, number] | null {
    try {
      const pos = this.options.mp.get?.(formId, "pos") as number[] | undefined;
      if (!pos || pos.length < 3) return null;
      return [pos[0], pos[1], pos[2]];
    } catch {
      return null;
    }
  }
}
