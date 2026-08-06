import type { EncounterLogger } from "./logging";
import type { ZoneRegistry } from "./ZoneRegistry";
import type {
  Clock,
  PlayerZoneState,
  WorldAdapter,
  ZoneTrackerEvent,
} from "./types";

export type ZoneTrackerListener = (event: ZoneTrackerEvent) => void;

/**
 * Polls player positions on an interval (default 2 Hz).
 * Emits PlayerEnteredZone / PlayerLeftZone / PlayerMovedInsideZone.
 * Never runs per-frame.
 */
export class PlayerZoneTracker {
  private readonly states = new Map<number, PlayerZoneState>();
  private readonly listeners = new Set<ZoneTrackerListener>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly intervalMs: number;

  constructor(
    private readonly zones: ZoneRegistry,
    private readonly world: WorldAdapter,
    private readonly clock: Clock,
    private readonly log: EncounterLogger,
    intervalMs = 500,
  ) {
    this.intervalMs = intervalMs;
  }

  onEvent(listener: ZoneTrackerListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), this.intervalMs);
    if (typeof this.timer === "object" && "unref" in this.timer) {
      (this.timer as NodeJS.Timeout).unref?.();
    }
    this.log.zone(`tracker started intervalMs=${this.intervalMs}`);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Exposed for tests / manual polling without setInterval. */
  tick(): void {
    const online = this.world.listOnlinePlayers();
    const seen = new Set<number>();

    for (const player of online) {
      if (!player.online) continue;
      seen.add(player.userId);
      const prev = this.states.get(player.userId);
      if (!prev) {
        this.log.zone(
          `track player=${player.userId} world=${player.worldSpace} pos=[${player.position.map((n) => Math.round(n)).join(",")}] level=${player.level}`,
        );
      }
      this.updatePlayer(player.userId, player.actorId, player.position, player.worldSpace, player.level);
    }

    for (const userId of [...this.states.keys()]) {
      if (!seen.has(userId)) {
        this.handleDisconnect(userId);
      }
    }
  }

  getState(userId: number): PlayerZoneState | undefined {
    return this.states.get(userId);
  }

  listPlayers(): PlayerZoneState[] {
    return [...this.states.values()];
  }

  private updatePlayer(
    userId: number,
    actorId: number,
    position: PlayerZoneState["position"],
    worldSpace: string,
    level: number,
  ): void {
    const prev = this.states.get(userId);
    let zoneId = prev?.zoneId ?? null;

    if (zoneId) {
      if (!this.zones.isInsideRetention(zoneId, position, worldSpace)) {
        const left = zoneId;
        zoneId = null;
        this.states.set(userId, { userId, zoneId, position, level, actorId });
        this.emit({ type: "PlayerLeftZone", userId, zoneId: left, position });
        this.log.zone(`player=${userId} left zone=${left}`);
      } else {
        this.states.set(userId, { userId, zoneId, position, level, actorId });
        this.emit({
          type: "PlayerMovedInsideZone",
          userId,
          zoneId,
          position,
          level,
          actorId,
        });
      }
      return;
    }

    const entered = this.zones.findZoneAt(position, worldSpace);
    this.states.set(userId, {
      userId,
      zoneId: entered,
      position,
      level,
      actorId,
    });
    if (entered) {
      this.emit({
        type: "PlayerEnteredZone",
        userId,
        zoneId: entered,
        position,
        level,
        actorId,
      });
      this.log.zone(`player=${userId} entered zone=${entered}`);
    }
  }

  private handleDisconnect(userId: number): void {
    const prev = this.states.get(userId);
    if (!prev) return;
    this.states.delete(userId);
    if (prev.zoneId) {
      this.emit({
        type: "PlayerLeftZone",
        userId,
        zoneId: prev.zoneId,
        position: prev.position,
      });
      this.log.zone(`player=${userId} disconnected → left zone=${prev.zoneId}`);
    }
  }

  private emit(event: ZoneTrackerEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
