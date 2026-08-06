import type { EncounterLogger } from "./logging";
import type { Clock, Encounter, ZoneConfig } from "./types";

export type DespawnCallback = (encounter: Encounter) => void;

/**
 * Tracks DESPAWN_PENDING timers. Cancelled if a player returns.
 */
export class EncounterDespawnService {
  private readonly pending = new Map<string, number>();

  constructor(
    private readonly clock: Clock,
    private readonly log: EncounterLogger,
  ) {}

  startDespawn(encounter: Encounter, zone: ZoneConfig): void {
    if (encounter.state === "DESPAWNED") return;
    const endsAt = this.clock.now() + zone.despawnSeconds * 1000;
    encounter.state = "DESPAWN_PENDING";
    encounter.despawnTimerEndsAt = endsAt;
    this.pending.set(encounter.encounterId, endsAt);
    this.log.despawn(
      `encounter=${encounter.encounterId} pending despawn in ${zone.despawnSeconds}s`,
    );
  }

  cancelDespawn(encounter: Encounter): void {
    if (encounter.state !== "DESPAWN_PENDING") return;
    encounter.state = "ACTIVE";
    encounter.despawnTimerEndsAt = null;
    this.pending.delete(encounter.encounterId);
    encounter.lastActivityAt = this.clock.now();
    this.log.despawn(
      `encounter=${encounter.encounterId} despawn cancelled — player returned`,
    );
  }

  /** Returns encounters whose despawn timer completed. */
  collectExpired(encounters: Iterable<Encounter>): Encounter[] {
    const now = this.clock.now();
    const expired: Encounter[] = [];
    for (const enc of encounters) {
      if (enc.state !== "DESPAWN_PENDING") continue;
      const endsAt = enc.despawnTimerEndsAt ?? this.pending.get(enc.encounterId);
      if (endsAt !== undefined && now >= endsAt) {
        expired.push(enc);
      }
    }
    return expired;
  }

  clear(encounterId: string): void {
    this.pending.delete(encounterId);
  }
}
