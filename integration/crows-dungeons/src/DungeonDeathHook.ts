import type { GlobalDungeonManager } from "./GlobalDungeonManager";
import type { SkyMpDungeonApi } from "./types";

/**
 * Outermost onDeath/onRespawn wrapper.
 * - Always chains previous handlers.
 * - Preserves `false` from Crows MonsterObserver.
 * - Returns `false` for required dungeon actors while ACTIVE/CLEARED to block
 *   RespawnWithDelay (~25s) until RESETTING revives them.
 */
export class DungeonDeathHook {
  private prevDeath: SkyMpDungeonApi["onDeath"] = null;
  private prevRespawn: SkyMpDungeonApi["onRespawn"] = null;
  private installed = false;

  constructor(
    private readonly mp: SkyMpDungeonApi,
    private readonly manager: GlobalDungeonManager,
  ) {}

  start(): void {
    if (this.installed) return;
    this.installed = true;
    this.prevDeath = this.mp.onDeath ?? null;
    this.prevRespawn = this.mp.onRespawn ?? null;

    this.mp.onDeath = (actorId, killerId) => {
      const prevResult = this.callPrevDeath(actorId, killerId);
      try {
        this.manager.onActorDeath(Number(actorId), Number(killerId));
      } catch {
        // never break gamemode
      }
      if (prevResult === false) return false;
      if (this.manager.shouldHoldNativeRespawn(Number(actorId))) {
        return false;
      }
      return prevResult;
    };

    this.mp.onRespawn = (actorId) => {
      const prevResult = this.callPrevRespawn(actorId);
      try {
        this.manager.onActorRespawn(Number(actorId));
      } catch {
        // ignore
      }
      return prevResult;
    };
  }

  stop(): void {
    if (!this.installed) return;
    this.installed = false;
    this.mp.onDeath = this.prevDeath ?? undefined;
    this.mp.onRespawn = this.prevRespawn ?? undefined;
  }

  private callPrevDeath(
    actorId: number,
    killerId: number,
  ): boolean | void {
    if (!this.prevDeath) return undefined;
    try {
      return this.prevDeath(actorId, killerId);
    } catch {
      return undefined;
    }
  }

  private callPrevRespawn(actorId: number): boolean | void {
    if (!this.prevRespawn) return undefined;
    try {
      return this.prevRespawn(actorId);
    } catch {
      return undefined;
    }
  }
}
