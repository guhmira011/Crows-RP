import type { EncounterLogger } from "./logging";
import type { EncounterDespawnService } from "./EncounterDespawnService";
import type { EncounterSpawner } from "./EncounterSpawner";
import type { SpawnPointSelector } from "./SpawnPointSelector";
import type { ZoneRegistry } from "./ZoneRegistry";
import type { CombatApiClient } from "./CombatApi";
import type {
  Clock,
  Encounter,
  EncounterPlayer,
  RandomSource,
  SpawnedMonster,
  Vec3,
  WorldAdapter,
  ZoneConfig,
  ZoneTrackerEvent,
} from "./types";
import { createEncounterId, distance3 } from "./util/helpers";

export type ResolveCharacterId = (userId: number) => string | undefined;

/**
 * Owns encounter lifecycle: create, group players, spawn, despawn, cooldown.
 */
export class EncounterManager {
  private readonly encounters = new Map<string, Encounter>();

  constructor(
    private readonly zones: ZoneRegistry,
    private readonly spawner: EncounterSpawner,
    private readonly despawn: EncounterDespawnService,
    private readonly spawnPoints: SpawnPointSelector,
    private readonly world: WorldAdapter,
    private readonly clock: Clock,
    private readonly random: RandomSource,
    private readonly log: EncounterLogger,
    private readonly combatApi?: CombatApiClient,
    private readonly resolveCharacterId?: ResolveCharacterId,
  ) {}

  handleTrackerEvent(event: ZoneTrackerEvent): void {
    switch (event.type) {
      case "PlayerEnteredZone":
        this.onPlayerEntered(event.userId, event.zoneId, event.position, event.level, event.actorId);
        break;
      case "PlayerLeftZone":
        this.onPlayerLeft(event.userId, event.zoneId);
        break;
      case "PlayerMovedInsideZone":
        this.onPlayerMoved(event.userId, event.zoneId, event.position, event.level, event.actorId);
        break;
    }
  }

  /** Process despawn timers + pack-wipe clear — call from service tick. */
  tick(): void {
    this.pollMonsterDeaths();
    this.pollPackWipes();
    this.processClearTimers();
    const expired = this.despawn.collectExpired(this.encounters.values());
    for (const enc of expired) {
      this.finalizeDespawn(enc);
    }
  }

  listEncounters(): Encounter[] {
    return [...this.encounters.values()];
  }

  getEncounter(encounterId: string): Encounter | undefined {
    return this.encounters.get(encounterId);
  }

  findEncounterForPlayer(userId: number): Encounter | undefined {
    for (const enc of this.encounters.values()) {
      if (enc.state === "DESPAWNED") continue;
      if (enc.players.has(userId)) return enc;
    }
    return undefined;
  }

  listActiveInZone(zoneId: string): Encounter[] {
    return [...this.encounters.values()].filter(
      (e) => e.zoneId === zoneId && e.state !== "DESPAWNED",
    );
  }

  forceSpawn(zoneId: string, userId: number, position: Vec3, level: number, actorId: number): Encounter | null {
    return this.onPlayerEntered(userId, zoneId, position, level, actorId);
  }

  forceDespawn(encounterId: string): boolean {
    const enc = this.encounters.get(encounterId);
    if (!enc || enc.state === "DESPAWNED") return false;
    this.finalizeDespawn(enc);
    return true;
  }

  resetEncounter(encounterId: string): boolean {
    const enc = this.encounters.get(encounterId);
    if (!enc) return false;
    this.spawner.despawnMonsters(enc);
    this.despawn.clear(encounterId);
    this.spawnPoints.clearCooldown(enc.zoneId, enc.spawnPointId);
    enc.players.clear();
    enc.state = "DESPAWNED";
    enc.despawnTimerEndsAt = null;
    enc.clearTimerEndsAt = null;
    this.encounters.delete(encounterId);
    this.log.encounter(`reset encounter=${encounterId}`);
    return true;
  }

  resetAll(): void {
    for (const id of [...this.encounters.keys()]) {
      this.resetEncounter(id);
    }
    this.spawnPoints.clearAll();
  }

  private onPlayerEntered(
    userId: number,
    zoneId: string,
    position: Vec3,
    level: number,
    actorId: number,
  ): Encounter | null {
    const zone = this.zones.get(zoneId);
    if (!zone) return null;

    const nearby = this.findNearbyEncounter(zone, position);
    if (nearby) {
      this.attachPlayer(nearby, userId, actorId, level);
      if (nearby.state === "DESPAWN_PENDING") {
        this.despawn.cancelDespawn(nearby);
      }
      return nearby;
    }

    const active = this.listActiveInZone(zoneId);
    if (active.length >= zone.maxEncounters) {
      const fallback = active[0];
      this.attachPlayer(fallback, userId, actorId, level);
      if (fallback.state === "DESPAWN_PENDING") {
        this.despawn.cancelDespawn(fallback);
      }
      this.log.encounter(
        `zone=${zoneId} maxEncounters reached — player=${userId} joined existing=${fallback.encounterId}`,
      );
      return fallback;
    }

    return this.createEncounter(zone, userId, actorId, level, position);
  }

  private onPlayerLeft(userId: number, zoneId: string): void {
    const enc = this.findEncounterForPlayer(userId);
    if (!enc || enc.zoneId !== zoneId) return;

    enc.players.delete(userId);
    enc.lastActivityAt = this.clock.now();
    this.log.encounter(
      `player=${userId} left encounter=${enc.encounterId} remainingPlayers=${enc.players.size}`,
    );

    if (enc.players.size === 0 && enc.state !== "DESPAWNED") {
      enc.clearTimerEndsAt = null;
      const zone = this.zones.get(zoneId);
      if (zone) this.despawn.startDespawn(enc, zone);
    }
  }

  private onPlayerMoved(
    userId: number,
    zoneId: string,
    position: Vec3,
    level: number,
    actorId: number,
  ): void {
    const existing = this.findEncounterForPlayer(userId);
    if (existing) {
      const p = existing.players.get(userId);
      if (p) {
        p.level = level;
        p.actorId = actorId;
      }
      existing.lastActivityAt = this.clock.now();
      if (existing.state === "DESPAWN_PENDING") {
        this.despawn.cancelDespawn(existing);
      }
      return;
    }

    // Player in zone but not yet in an encounter (e.g. entered between ticks)
    this.onPlayerEntered(userId, zoneId, position, level, actorId);
  }

  private createEncounter(
    zone: ZoneConfig,
    userId: number,
    actorId: number,
    level: number,
    playerPos: Vec3,
  ): Encounter | null {
    const occupied = this.listActiveInZone(zone.zoneId).map((e) => ({
      position: e.center,
      spawnPointId: e.spawnPointId,
    }));
    const spawnPoint = this.spawnPoints.select(zone, occupied);
    if (!spawnPoint) {
      this.log.encounter(
        `zone=${zone.zoneId} cannot create encounter — no spawn point available (cooldown/distance)`,
      );
      return null;
    }

    const encounter: Encounter = {
      encounterId: createEncounterId(this.clock, this.random),
      zoneId: zone.zoneId,
      spawnPointId: spawnPoint.id,
      state: "CREATED",
      spawnTime: 0,
      lastActivityAt: this.clock.now(),
      players: new Map(),
      monsters: [],
      despawnTimerEndsAt: null,
      clearTimerEndsAt: null,
      center: [...spawnPoint.position] as Vec3,
    };

    this.attachPlayer(encounter, userId, actorId, level);
    this.encounters.set(encounter.encounterId, encounter);

    const baseLevel = this.computeBaseLevel(encounter);
    this.log.encounter(
      `created encounter=${encounter.encounterId} zone=${zone.zoneId} spawnPoint=${spawnPoint.id} player=${userId} baseLevel=${baseLevel}`,
    );

    this.spawner.spawnForEncounter(encounter, zone, baseLevel);
    return encounter;
  }

  private attachPlayer(
    encounter: Encounter,
    userId: number,
    actorId: number,
    level: number,
  ): void {
    if (encounter.players.has(userId)) {
      const existing = encounter.players.get(userId)!;
      existing.level = level;
      existing.actorId = actorId;
      return;
    }
    const player: EncounterPlayer = {
      userId,
      actorId,
      level,
      joinedAt: this.clock.now(),
    };
    encounter.players.set(userId, player);
    encounter.lastActivityAt = this.clock.now();
    this.log.encounter(
      `player=${userId} joined encounter=${encounter.encounterId} players=${encounter.players.size} monsters=${encounter.monsters.length}`,
    );
  }

  private findNearbyEncounter(zone: ZoneConfig, position: Vec3): Encounter | undefined {
    let best: Encounter | undefined;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const enc of this.listActiveInZone(zone.zoneId)) {
      const d = distance3(position, enc.center);
      if (d <= zone.groupingDistance && d < bestDist) {
        best = enc;
        bestDist = d;
      }
    }
    return best;
  }

  private computeBaseLevel(encounter: Encounter): number {
    let max = 1;
    for (const p of encounter.players.values()) {
      if (p.level > max) max = p.level;
    }
    return max;
  }

  /** Start clear timer when every monster in an ACTIVE encounter is dead. */
  private pollPackWipes(): void {
    if (!this.world.isMonsterDead) return;
    for (const enc of this.encounters.values()) {
      if (enc.state !== "ACTIVE") continue;
      if (enc.clearTimerEndsAt != null) continue;
      if (enc.monsters.length === 0) continue;
      if (enc.players.size === 0) continue;

      const allDead = enc.monsters.every((m) => this.world.isMonsterDead!(m.formId) === true);
      if (!allDead) continue;

      const zone = this.zones.get(enc.zoneId);
      const waitSec = zone?.clearRespawnSeconds ?? 30;
      enc.clearTimerEndsAt = this.clock.now() + waitSec * 1000;
      this.log.spawn(
        `encounter=${enc.encounterId} pack wiped — corpses linger ${waitSec}s then clearRespawn`,
      );
    }
  }

  /**
   * Detecta alive→dead por monstro e reporta kill ao backend (XP autoritativo).
   * Gamemode não envia amount — só spawnId + killerCharacterId.
   * Fase 1: NÃO gera/muta loot — apenas log DEBUG do inventário nativo.
   */
  private pollMonsterDeaths(): void {
    if (!this.world.isMonsterDead) return;
    for (const enc of this.encounters.values()) {
      if (enc.state !== "ACTIVE" && enc.state !== "DESPAWN_PENDING") continue;
      for (const monster of enc.monsters) {
        if (monster.deathReported) continue;
        if (this.world.isMonsterDead(monster.formId) !== true) continue;
        monster.deathReported = true;
        this.logNativeInventoryOnDeath(monster);
        if (this.combatApi) {
          void this.reportMonsterKill(enc, monster);
        }
      }
    }
  }

  /** DEBUG only — não muta inventário. */
  private logNativeInventoryOnDeath(monster: SpawnedMonster): void {
    const debug = String(process.env.CROWS_LOOT_DEBUG || "")
      .trim()
      .toLowerCase();
    if (!(debug === "1" || debug === "true" || debug === "yes" || debug === "on")) {
      return;
    }
    const inventoryAfterDeath = this.world.getMonsterInventory?.(monster.formId) ?? [];
    this.log.spawn(
      JSON.stringify({
        event: "crows_mob_death_inventory",
        level: "DEBUG",
        templateId: monster.templateId,
        formId: `0x${monster.formId.toString(16)}`,
        monsterId: monster.monsterId,
        inventoryBeforeDeath: monster.inventoryAtSpawn ?? [],
        inventoryAfterDeath,
      }),
    );
  }

  private async reportMonsterKill(enc: Encounter, monster: SpawnedMonster): Promise<void> {
    if (!this.combatApi) return;
    const killer = this.resolveKiller(enc, monster);
    if (!killer) {
      this.log.spawn(
        `encounter=${enc.encounterId} monster=${monster.monsterId} dead sem killer resolvido — XP ignorado`,
      );
      return;
    }
    try {
      const result = await this.combatApi.reportKill({
        spawnId: monster.monsterId,
        killerCharacterId: killer.characterId,
        templateId: monster.templateId,
        monsterLevel: monster.level,
        encounterId: enc.encounterId,
      });
      this.log.spawn(
        `encounter=${enc.encounterId} kill monster=${monster.monsterId} template=${monster.templateId} killer=${killer.characterId} awarded=${result?.awarded ?? false} amount=${result?.amount ?? 0}`,
      );
    } catch (e) {
      this.log.spawn(`encounter=${enc.encounterId} kill report failed monster=${monster.monsterId}: ${e}`);
    }
  }

  private resolveKiller(
    enc: Encounter,
    monster: SpawnedMonster,
  ): { userId: number; characterId: string } | null {
    if (!this.resolveCharacterId || enc.players.size === 0) return null;

    let candidate: EncounterPlayer | undefined;
    if (enc.players.size === 1) {
      candidate = [...enc.players.values()][0];
    } else {
      let bestDist = Number.POSITIVE_INFINITY;
      for (const p of enc.players.values()) {
        const snap = this.world.getPlayer(p.userId);
        if (!snap) continue;
        const d = distance3(snap.position, monster.position);
        if (d < bestDist) {
          bestDist = d;
          candidate = p;
        }
      }
      if (!candidate) candidate = [...enc.players.values()][0];
    }
    if (!candidate) return null;
    const characterId = this.resolveCharacterId(candidate.userId);
    if (!characterId) return null;
    return { userId: candidate.userId, characterId };
  }

  private processClearTimers(): void {
    const now = this.clock.now();
    for (const enc of [...this.encounters.values()]) {
      if (enc.clearTimerEndsAt == null) continue;
      if (now < enc.clearTimerEndsAt) continue;
      if (enc.players.size === 0) {
        enc.clearTimerEndsAt = null;
        continue;
      }
      this.respawnAfterClear(enc);
    }
  }

  /** Remove wiped pack and immediately create a new encounter for remaining players. */
  private respawnAfterClear(encounter: Encounter): void {
    const zone = this.zones.get(encounter.zoneId);
    const players = [...encounter.players.values()];
    const oldId = encounter.encounterId;
    const oldSpawnPoint = encounter.spawnPointId;
    const fallbackPos = encounter.center;

    this.spawner.despawnMonsters(encounter);
    encounter.clearTimerEndsAt = null;
    encounter.despawnTimerEndsAt = null;
    encounter.state = "DESPAWNED";
    encounter.players.clear();
    this.despawn.clear(oldId);
    this.encounters.delete(oldId);

    // Brief cooldown only on the used point so the next pack prefers another spot.
    if (zone) {
      this.spawnPoints.markCooldown(zone.zoneId, oldSpawnPoint, Math.min(5, zone.respawnSeconds));
    }

    this.log.spawn(`encounter=${oldId} cleared after wipe — respawning for ${players.length} player(s)`);

    if (!zone || players.length === 0) return;

    const lead = players[0];
    const snap = this.world.getPlayer(lead.userId);
    const pos = snap?.position ?? fallbackPos;
    const created = this.createEncounter(zone, lead.userId, lead.actorId, lead.level, pos);
    if (!created) {
      this.log.encounter(
        `zone=${zone.zoneId} wipe-respawn deferred — no spawn point (cooldown); players stay unmatched until next enter/move`,
      );
      return;
    }
    for (const other of players.slice(1)) {
      this.attachPlayer(created, other.userId, other.actorId, other.level);
    }
  }

  private finalizeDespawn(encounter: Encounter): void {
    const zone = this.zones.get(encounter.zoneId);
    const aliveMs = encounter.spawnTime > 0 ? this.clock.now() - encounter.spawnTime : 0;
    const monsterCount = encounter.monsters.length;

    this.spawner.despawnMonsters(encounter);
    encounter.state = "DESPAWNED";
    encounter.despawnTimerEndsAt = null;
    encounter.clearTimerEndsAt = null;
    encounter.players.clear();
    this.despawn.clear(encounter.encounterId);

    if (zone) {
      this.spawnPoints.markCooldown(zone.zoneId, encounter.spawnPointId, zone.respawnSeconds);
    }

    this.log.despawn(
      `encounter=${encounter.encounterId} despawned monsters=${monsterCount} aliveMs=${aliveMs} cooldown=${zone?.respawnSeconds ?? "?"}s spawnPoint=${encounter.spawnPointId}`,
    );
    this.encounters.delete(encounter.encounterId);
  }
}
