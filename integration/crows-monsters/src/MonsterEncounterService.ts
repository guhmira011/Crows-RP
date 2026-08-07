import { createEncounterLogger, type EncounterLogger, type LogFn } from "./logging";
import { defaultConfigPaths, loadMonsterTemplates, loadZoneConfig } from "./configLoader";
import { ZoneRegistry } from "./ZoneRegistry";
import { MonsterTemplateRegistry } from "./MonsterTemplateRegistry";
import { PlayerZoneTracker } from "./PlayerZoneTracker";
import { SpawnPointSelector } from "./SpawnPointSelector";
import { EncounterSpawner } from "./EncounterSpawner";
import { EncounterDespawnService } from "./EncounterDespawnService";
import { EncounterManager } from "./EncounterManager";
import { EncounterDebugService } from "./EncounterDebugService";
import type { Clock, RandomSource, WorldAdapter, ZoneConfig } from "./types";
import { MathRandom, SystemClock } from "./util/helpers";

export interface MonsterEncounterServiceOptions {
  world: WorldAdapter;
  zoneConfigPath?: string;
  templatesPath?: string;
  zoneConfig?: ZoneConfig;
  templates?: import("./types").MonsterTemplate[];
  clock?: Clock;
  random?: RandomSource;
  log?: LogFn;
  /** Start PlayerZoneTracker interval automatically (default true). */
  autoStartTracker?: boolean;
  configRoot?: string;
}

/**
 * Facade wiring all PoC modules. Attach from gamemode via attachCrowsMonsters().
 */
export class MonsterEncounterService {
  readonly zones: ZoneRegistry;
  readonly templates: MonsterTemplateRegistry;
  readonly tracker: PlayerZoneTracker;
  readonly spawnPoints: SpawnPointSelector;
  readonly spawner: EncounterSpawner;
  readonly despawn: EncounterDespawnService;
  readonly manager: EncounterManager;
  readonly debug: EncounterDebugService;
  readonly log: EncounterLogger;
  readonly clock: Clock;

  private despawnTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: MonsterEncounterServiceOptions) {
    this.log = createEncounterLogger(options.log ?? console.log);
    this.clock = options.clock ?? new SystemClock();
    const random = options.random ?? new MathRandom();

    const paths = defaultConfigPaths(options.configRoot);
    const zoneConfig =
      options.zoneConfig ??
      loadZoneConfig(options.zoneConfigPath ?? paths.zoneConfigPath);
    const templates =
      options.templates ??
      loadMonsterTemplates(options.templatesPath ?? paths.templatesPath);

    this.zones = new ZoneRegistry(this.log);
    this.zones.register(zoneConfig);

    this.templates = new MonsterTemplateRegistry();
    this.templates.registerAll(templates);

    this.spawnPoints = new SpawnPointSelector(this.clock, random);
    this.spawner = new EncounterSpawner(
      this.templates,
      options.world,
      this.clock,
      random,
      this.log,
    );
    this.despawn = new EncounterDespawnService(this.clock, this.log);
    this.manager = new EncounterManager(
      this.zones,
      this.spawner,
      this.despawn,
      this.spawnPoints,
      options.world,
      this.clock,
      random,
      this.log,
    );
    this.tracker = new PlayerZoneTracker(
      this.zones,
      options.world,
      this.clock,
      this.log,
      zoneConfig.trackerIntervalMs ?? 500,
    );
    this.debug = new EncounterDebugService(this);

    this.tracker.onEvent((event) => this.manager.handleTrackerEvent(event));

    if (options.autoStartTracker !== false) {
      this.start();
    }
  }

  start(): void {
    this.tracker.start();
    if (!this.despawnTimer) {
      this.despawnTimer = setInterval(() => this.manager.tick(), 250);
      if (typeof this.despawnTimer === "object" && "unref" in this.despawnTimer) {
        (this.despawnTimer as NodeJS.Timeout).unref?.();
      }
    }
    this.log.encounter("MonsterEncounterService started");
  }

  stop(): void {
    this.tracker.stop();
    if (this.despawnTimer) {
      clearInterval(this.despawnTimer);
      this.despawnTimer = null;
    }
  }

  /** Manual pump for tests (tracker + despawn). */
  tick(): void {
    this.tracker.tick();
    this.manager.tick();
  }
}
