import type { Clock, RandomSource, SpawnPointConfig, ZoneConfig } from "./types";
import { pickWeighted } from "./util/helpers";

/**
 * Selects an enabled spawn point by weight, skipping points on cooldown
 * and respecting minimumEncounterDistance from active encounter centers.
 */
export class SpawnPointSelector {
  private readonly cooldowns = new Map<string, number>();

  constructor(
    private readonly clock: Clock,
    private readonly random: RandomSource,
  ) {}

  markCooldown(zoneId: string, spawnPointId: string, respawnSeconds: number): void {
    const key = this.key(zoneId, spawnPointId);
    this.cooldowns.set(key, this.clock.now() + respawnSeconds * 1000);
  }

  clearCooldown(zoneId: string, spawnPointId: string): void {
    this.cooldowns.delete(this.key(zoneId, spawnPointId));
  }

  clearAll(): void {
    this.cooldowns.clear();
  }

  isOnCooldown(zoneId: string, spawnPointId: string): boolean {
    const until = this.cooldowns.get(this.key(zoneId, spawnPointId));
    if (until === undefined) return false;
    if (this.clock.now() >= until) {
      this.cooldowns.delete(this.key(zoneId, spawnPointId));
      return false;
    }
    return true;
  }

  cooldownRemainingMs(zoneId: string, spawnPointId: string): number {
    const until = this.cooldowns.get(this.key(zoneId, spawnPointId));
    if (until === undefined) return 0;
    return Math.max(0, until - this.clock.now());
  }

  select(
    zone: ZoneConfig,
    occupiedCenters: Array<{ position: [number, number, number]; spawnPointId: string }>,
  ): SpawnPointConfig | null {
    const candidates = zone.spawnPoints.filter((sp) => {
      if (!sp.enabled) return false;
      if (this.isOnCooldown(zone.zoneId, sp.id)) return false;
      for (const occ of occupiedCenters) {
        const dx = sp.position[0] - occ.position[0];
        const dy = sp.position[1] - occ.position[1];
        const dz = sp.position[2] - occ.position[2];
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (dist < zone.minimumEncounterDistance) return false;
      }
      return true;
    });

    if (candidates.length === 0) return null;
    return pickWeighted(candidates, this.random);
  }

  listCooldowns(zoneId: string): Array<{ spawnPointId: string; remainingMs: number }> {
    const out: Array<{ spawnPointId: string; remainingMs: number }> = [];
    for (const [key, until] of this.cooldowns) {
      if (!key.startsWith(`${zoneId}::`)) continue;
      const remaining = Math.max(0, until - this.clock.now());
      if (remaining <= 0) continue;
      out.push({ spawnPointId: key.slice(zoneId.length + 2), remainingMs: remaining });
    }
    return out;
  }

  private key(zoneId: string, spawnPointId: string): string {
    return `${zoneId}::${spawnPointId}`;
  }
}
