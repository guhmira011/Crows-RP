import type {
  CrowsMobMeta,
  InventoryEntry,
  PlayerSnapshot,
  SpawnRequest,
  Vec3,
  WorldAdapter,
} from "../types";

const CROWS_MOB_PROP = "private.crowsMob";

export interface SkyMpApi {
  get?(formId: number, propertyName: string): unknown;
  set?(formId: number, propertyName: string, value: unknown): void;
  place?(baseFormId: number): number;
  destroyActor?(formId: number): void;
  getUserActor?(userId: number): number;
  getUserByActor?(actorFormId: number): number;
  getActorPos?(actorId: number): number[];
  getDescFromId?(formId: number): string;
  getIdFromDesc?(formDesc: string): number;
  on?(event: string, handler: (...args: unknown[]) => void): void;
  onDeath?: ((actorId: number, killerId: number) => void) | null;
  onRespawn?: ((actorId: number) => void) | null;
}

export interface SkyMpWorldAdapterOptions {
  mp: SkyMpApi;
  /** Resolve character level for a userId (HUD/session). Default: 1 */
  getPlayerLevel?: (userId: number) => number;
  log?: (message: string) => void;
}

/**
 * SkyMP gamemode adapter:
 * - Positions via mp.get(actorId, "pos") / worldOrCellDesc
 * - Spawn via mp.place(baseFormId) + mp.set pos/worldOrCellDesc
 * - Loot via mp.set(formId, "inventory", { entries })
 * - Despawn via mp.destroyActor
 */
export class SkyMpWorldAdapter implements WorldAdapter {
  private readonly online = new Set<number>();
  private readonly getPlayerLevel: (userId: number) => number;
  private readonly log: (message: string) => void;
  private lastOnlineReseedAt = 0;

  constructor(private readonly options: SkyMpWorldAdapterOptions) {
    this.getPlayerLevel = options.getPlayerLevel ?? (() => 1);
    this.log = options.log ?? ((m) => console.log(`[CROWS_SPAWN] ${m}`));
    this.attachLifecycle();
    this.seedOnlinePlayers();
  }

  listOnlinePlayers(): PlayerSnapshot[] {
    // Re-seed throttled (não a cada tick de 500ms) — evita pressão/desync sob carga.
    const now = Date.now();
    if (now - this.lastOnlineReseedAt > 5000) {
      this.lastOnlineReseedAt = now;
      this.seedOnlinePlayers();
    }
    const out: PlayerSnapshot[] = [];
    for (const userId of this.online) {
      const snap = this.getPlayer(userId);
      if (snap) out.push(snap);
    }
    return out;
  }

  getPlayer(userId: number): PlayerSnapshot | undefined {
    const mp = this.options.mp;
    if (!mp.getUserActor || !mp.get) return undefined;
    const actorId = mp.getUserActor(userId);
    if (!actorId) return undefined;
    try {
      const pos = mp.get(actorId, "pos") as number[] | undefined;
      const world = mp.get(actorId, "worldOrCellDesc") as string | undefined;
      if (!pos || pos.length < 3 || !world) return undefined;
      return {
        userId,
        actorId,
        position: [pos[0], pos[1], pos[2]],
        worldSpace: world,
        level: this.getPlayerLevel(userId),
        online: this.online.has(userId),
      };
    } catch {
      return undefined;
    }
  }

  spawnMonster(request: SpawnRequest): number {
    const mp = this.options.mp;
    if (!mp.place || !mp.set) {
      throw new Error("SkyMpWorldAdapter: mp.place/mp.set unavailable");
    }
    const formId = mp.place(request.baseFormId);
    mp.set(formId, "locationalData", {
      cellOrWorldDesc: request.worldSpace,
      pos: request.position,
      rot: [0, 0, request.angleZ ?? 0],
    });
    this.log(
      `placed template=${request.templateId} formId=0x${formId.toString(16)} base=0x${request.baseFormId.toString(16)} level=${request.level}`,
    );
    return formId;
  }

  setMonsterInventory(formId: number, entries: InventoryEntry[]): void {
    const mp = this.options.mp;
    if (!mp.set) return;
    const normalized = entries
      .filter((e) => e.baseId > 0 && e.count > 0)
      .map((e) => ({ baseId: Number(e.baseId), count: Number(e.count) }));
    mp.set(formId, "inventory", { entries: normalized });
  }

  getMonsterInventory(formId: number): InventoryEntry[] | undefined {
    const mp = this.options.mp;
    if (!mp.get) return undefined;
    try {
      const inv = mp.get(formId, "inventory") as { entries?: InventoryEntry[] } | undefined;
      if (!inv || !Array.isArray(inv.entries)) return [];
      return inv.entries.map((e) => ({
        baseId: Number(e.baseId),
        count: Number(e.count),
      }));
    } catch {
      return undefined;
    }
  }

  setCrowsMobMeta(formId: number, meta: CrowsMobMeta): void {
    const mp = this.options.mp;
    if (!mp.set) return;
    try {
      mp.set(formId, CROWS_MOB_PROP, {
        spawnedByCrows: true,
        monsterId: String(meta.monsterId),
        templateId: String(meta.templateId),
        level: Number(meta.level) || 1,
        zoneId: String(meta.zoneId || ""),
        tier: meta.tier,
        lootTable: meta.lootTable,
      });
    } catch (e) {
      this.log(
        `setCrowsMobMeta failed formId=0x${formId.toString(16)}: ${e instanceof Error ? e.message : e}`,
      );
    }
  }

  getCrowsMobMeta(formId: number): CrowsMobMeta | undefined {
    const mp = this.options.mp;
    if (!mp.get) return undefined;
    try {
      const raw = mp.get(formId, CROWS_MOB_PROP) as CrowsMobMeta | undefined;
      if (raw && raw.spawnedByCrows === true) return raw;
    } catch {
      return undefined;
    }
    return undefined;
  }

  despawnMonster(formId: number): void {
    const mp = this.options.mp;
    // Preferir disable: DestroyActor sem limpar hosters causava segfault (exit 139)
    // ~30s após wipe do pack (clearRespawn).
    if (mp.set) {
      try {
        mp.set(formId, "isDisabled", true);
        this.log(`despawn disabled formId=0x${formId.toString(16)}`);
        return;
      } catch (e) {
        this.log(
          `despawn disable failed formId=0x${formId.toString(16)}: ${e instanceof Error ? e.message : e}`,
        );
      }
    }
    if (mp.destroyActor) {
      try {
        mp.destroyActor(formId);
      } catch (e) {
        this.log(
          `despawn destroyActor failed formId=0x${formId.toString(16)}: ${e instanceof Error ? e.message : e}`,
        );
      }
    }
  }

  isMonsterDead(formId: number): boolean | undefined {
    const mp = this.options.mp;
    if (!mp.get) return undefined;
    try {
      const dead = mp.get(formId, "isDead");
      if (typeof dead === "boolean") return dead;
      return undefined;
    } catch {
      return undefined;
    }
  }

  setMonsterPosition(formId: number, position: Vec3, worldSpace: string): void {
    const mp = this.options.mp;
    mp.set?.(formId, "locationalData", {
      cellOrWorldDesc: worldSpace,
      pos: position,
      rot: [0, 0, 0],
    });
  }

  markOnline(userId: number): void {
    this.online.add(userId);
  }

  markOffline(userId: number): void {
    this.online.delete(userId);
  }

  private attachLifecycle(): void {
    const mp = this.options.mp;
    if (!mp.on) return;
    mp.on("connect", (userId: unknown) => {
      this.online.add(Number(userId));
    });
    mp.on("disconnect", (userId: unknown) => {
      this.online.delete(Number(userId));
    });
  }

  /** Seed users already connected when the gamemode attaches mid-session. */
  private seedOnlinePlayers(): void {
    const mp = this.options.mp;
    if (!mp.get) return;
    try {
      const onlineActors = mp.get(0, "onlinePlayers") as number[] | undefined;
      if (!Array.isArray(onlineActors)) return;
      for (const actorId of onlineActors) {
        const userId = mp.getUserByActor?.(Number(actorId));
        if (typeof userId === "number" && userId >= 0) {
          this.online.add(userId);
        }
      }
      if (this.online.size > 0) {
        this.log(`seeded ${this.online.size} online player(s) from onlinePlayers`);
      }
    } catch {
      // ignore — connect events will populate after restart
    }
  }
}
