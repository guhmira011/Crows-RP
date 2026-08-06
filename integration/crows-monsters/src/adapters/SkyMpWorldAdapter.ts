import type { PlayerSnapshot, SpawnRequest, Vec3, WorldAdapter } from "../types";

export interface SkyMpApi {
  get?(formId: number, propertyName: string): unknown;
  set?(formId: number, propertyName: string, value: unknown): void;
  place?(baseFormId: number): number;
  destroyActor?(formId: number): void;
  getUserActor?(userId: number): number;
  getActorPos?(actorId: number): number[];
  on?(event: string, handler: (...args: unknown[]) => void): void;
  /** onlinePlayers property on form 0 */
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
 * - Despawn via mp.destroyActor
 */
export class SkyMpWorldAdapter implements WorldAdapter {
  private readonly online = new Set<number>();
  private readonly getPlayerLevel: (userId: number) => number;
  private readonly log: (message: string) => void;

  constructor(private readonly options: SkyMpWorldAdapterOptions) {
    this.getPlayerLevel = options.getPlayerLevel ?? (() => 1);
    this.log = options.log ?? ((m) => console.log(`[CROWS_SPAWN] ${m}`));
    this.attachLifecycle();
  }

  listOnlinePlayers(): PlayerSnapshot[] {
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
    mp.set(formId, "pos", request.position);
    mp.set(formId, "worldOrCellDesc", request.worldSpace);
    if (request.angleZ !== undefined) {
      mp.set(formId, "angle", [0, 0, request.angleZ]);
    }
    this.log(
      `placed template=${request.templateId} formId=0x${formId.toString(16)} base=0x${request.baseFormId.toString(16)} level=${request.level}`,
    );
    return formId;
  }

  despawnMonster(formId: number): void {
    const mp = this.options.mp;
    if (mp.destroyActor) {
      mp.destroyActor(formId);
    } else if (mp.set) {
      mp.set(formId, "isDisabled", true);
    }
  }

  setMonsterPosition(formId: number, position: Vec3, worldSpace: string): void {
    const mp = this.options.mp;
    mp.set?.(formId, "pos", position);
    mp.set?.(formId, "worldOrCellDesc", worldSpace);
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
}
