import type { ZoneConfig } from "./types";
import { distance3 } from "./util/helpers";
import type { Vec3 } from "./types";
import type { EncounterLogger } from "./logging";

export class ZoneRegistry {
  private readonly zones = new Map<string, ZoneConfig>();

  constructor(private readonly log?: EncounterLogger) {}

  register(config: ZoneConfig): void {
    this.zones.set(config.zoneId, config);
    this.log?.zone(
      `registered zone=${config.zoneId} region="${config.regionName}" world=${config.worldSpace} activation=${config.activationRadius} retention=${config.retentionRadius}`,
    );
  }

  get(zoneId: string): ZoneConfig | undefined {
    return this.zones.get(zoneId);
  }

  list(): ZoneConfig[] {
    return [...this.zones.values()];
  }

  /** Returns zoneId if position is within activationRadius of any zone in the same worldSpace. */
  findZoneAt(position: Vec3, worldSpace: string): string | null {
    for (const zone of this.zones.values()) {
      if (zone.worldSpace !== worldSpace) continue;
      if (distance3(position, zone.center) <= zone.activationRadius) {
        return zone.zoneId;
      }
    }
    return null;
  }

  /** True while player remains inside retentionRadius (used after already being in zone). */
  isInsideRetention(zoneId: string, position: Vec3, worldSpace: string): boolean {
    const zone = this.zones.get(zoneId);
    if (!zone) return false;
    if (zone.worldSpace !== worldSpace) return false;
    return distance3(position, zone.center) <= zone.retentionRadius;
  }
}
