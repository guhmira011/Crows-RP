import type { MonsterEncounterService } from "./MonsterEncounterService";

export interface DebugCommandResult {
  ok: boolean;
  message: string;
  data?: unknown;
}

/**
 * Administrative debug commands for the encounter PoC.
 * Invoked via chat/console bridge or direct API in tests.
 */
export class EncounterDebugService {
  constructor(private readonly service: MonsterEncounterService) {}

  execute(command: string, args: string[] = []): DebugCommandResult {
    const cmd = command.trim().toLowerCase();
    switch (cmd) {
      case "spawn":
      case "spawn encounter":
        return this.spawnEncounter(args);
      case "despawn":
      case "despawn encounter":
        return this.despawnEncounter(args);
      case "list":
      case "list encounters":
        return this.listEncounters();
      case "list players":
        return this.listPlayers();
      case "list zones":
        return this.listZones();
      case "list monsters":
        return this.listMonsters(args);
      case "reset":
      case "reset encounter":
        return this.resetEncounter(args);
      case "reset all":
        this.service.manager.resetAll();
        return { ok: true, message: "all encounters reset" };
      case "help":
        return {
          ok: true,
          message:
            "commands: spawn | despawn [id] | list | list players | list zones | list monsters [id] | reset [id] | reset all",
        };
      default:
        return { ok: false, message: `unknown command: ${command}` };
    }
  }

  private spawnEncounter(args: string[]): DebugCommandResult {
    const zoneId = args[0] ?? this.service.zones.list()[0]?.zoneId;
    if (!zoneId) return { ok: false, message: "no zone" };
    const zone = this.service.zones.get(zoneId);
    if (!zone) return { ok: false, message: `unknown zone ${zoneId}` };

    const userId = Number(args[1] ?? 1);
    const level = Number(args[2] ?? 10);
    const player = this.service.tracker.getState(userId);
    const position = player?.position ?? ([...zone.center] as [number, number, number]);
    const actorId = player?.actorId ?? 0xff000000;

    const enc = this.service.manager.forceSpawn(zoneId, userId, position, level, actorId);
    if (!enc) return { ok: false, message: "spawn failed (cooldown or limits)" };
    this.service.log.debug(`admin spawn encounter=${enc.encounterId}`);
    return {
      ok: true,
      message: `spawned ${enc.encounterId} monsters=${enc.monsters.length}`,
      data: this.serializeEncounter(enc),
    };
  }

  private despawnEncounter(args: string[]): DebugCommandResult {
    const id = args[0] ?? this.service.manager.listEncounters()[0]?.encounterId;
    if (!id) return { ok: false, message: "no encounter" };
    const ok = this.service.manager.forceDespawn(id);
    this.service.log.debug(`admin despawn encounter=${id} ok=${ok}`);
    return { ok, message: ok ? `despawned ${id}` : `not found ${id}` };
  }

  private resetEncounter(args: string[]): DebugCommandResult {
    const id = args[0] ?? this.service.manager.listEncounters()[0]?.encounterId;
    if (!id) return { ok: false, message: "no encounter" };
    const ok = this.service.manager.resetEncounter(id);
    return { ok, message: ok ? `reset ${id}` : `not found ${id}` };
  }

  private listEncounters(): DebugCommandResult {
    const data = this.service.manager.listEncounters().map((e) => this.serializeEncounter(e));
    return { ok: true, message: `${data.length} encounter(s)`, data };
  }

  private listPlayers(): DebugCommandResult {
    const data = this.service.tracker.listPlayers().map((p) => ({
      userId: p.userId,
      zoneId: p.zoneId,
      level: p.level,
      position: p.position,
      encounterId: this.service.manager.findEncounterForPlayer(p.userId)?.encounterId ?? null,
    }));
    return { ok: true, message: `${data.length} player(s)`, data };
  }

  private listZones(): DebugCommandResult {
    const data = this.service.zones.list().map((z) => ({
      zoneId: z.zoneId,
      regionName: z.regionName,
      worldSpace: z.worldSpace,
      activationRadius: z.activationRadius,
      retentionRadius: z.retentionRadius,
      maxEncounters: z.maxEncounters,
      maxAlive: z.maxAlive,
      spawnPoints: z.spawnPoints.length,
    }));
    return { ok: true, message: `${data.length} zone(s)`, data };
  }

  private listMonsters(args: string[]): DebugCommandResult {
    const encs = args[0]
      ? [this.service.manager.getEncounter(args[0])].filter(Boolean)
      : this.service.manager.listEncounters();
    const data = encs.flatMap((e) =>
      (e?.monsters ?? []).map((m) => ({
        encounterId: e!.encounterId,
        ...m,
      })),
    );
    return { ok: true, message: `${data.length} monster(s)`, data };
  }

  private serializeEncounter(e: import("./types").Encounter) {
    return {
      encounterId: e.encounterId,
      zoneId: e.zoneId,
      spawnPointId: e.spawnPointId,
      state: e.state,
      spawnTime: e.spawnTime,
      lastActivityAt: e.lastActivityAt,
      despawnTimerEndsAt: e.despawnTimerEndsAt,
      center: e.center,
      players: [...e.players.values()],
      monsters: e.monsters,
    };
  }
}
