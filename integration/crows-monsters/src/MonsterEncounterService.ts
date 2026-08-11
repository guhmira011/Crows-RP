import { createEncounterLogger, type EncounterLogger, type LogFn } from "./logging";
import { defaultConfigPaths, loadMonsterTemplates, loadZoneConfig } from "./configLoader";
import { ZoneRegistry } from "./ZoneRegistry";
import { MonsterTemplateRegistry } from "./MonsterTemplateRegistry";
import { PlayerZoneTracker } from "./PlayerZoneTracker";
import { SpawnPointSelector } from "./SpawnPointSelector";
import { EncounterSpawner } from "./EncounterSpawner";
import { EncounterDespawnService } from "./EncounterDespawnService";
import { EncounterManager, type ResolveCharacterId } from "./EncounterManager";
import { EncounterDebugService } from "./EncounterDebugService";
import type { CombatApiClient } from "./CombatApi";
import type { Clock, RandomSource, WorldAdapter, ZoneConfig } from "./types";
import { MathRandom, SystemClock } from "./util/helpers";
import { VanillaNpcObserver } from "./vanilla/VanillaNpcObserver";
import type { SkyMpVanillaApi } from "./vanilla/VanillaNpcObserver";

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
  /** Backend combat XP bridge (register spawn + report kill). */
  combatApi?: CombatApiClient;
  /** Resolve SkyMP userId → characterId UUID. */
  resolveCharacterId?: ResolveCharacterId;
  /**
   * API SkyMP para observação de NPCs vanilla (onDeath/onRespawn).
   * Sem isto, o observer vanilla não inicia — encontros Crows (exterior) seguem normais.
   */
  mp?: SkyMpVanillaApi;
  /** Cells opcionais para filtrar discovery vanilla. */
  vanillaAllowedCells?: string[];
  enableVanillaNpcObserver?: boolean;
  vanillaDiscoveryIntervalMs?: number;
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
  readonly vanillaNpcObserver: VanillaNpcObserver | null;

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
    const combatApi = options.combatApi;
    this.spawner = new EncounterSpawner(
      this.templates,
      options.world,
      this.clock,
      random,
      this.log,
      combatApi
        ? (monster, encounter, zone) => {
            void combatApi.registerSpawn({
              spawnId: monster.monsterId,
              templateId: monster.templateId,
              level: monster.level,
              encounterId: encounter.encounterId,
              zoneId: zone.zoneId,
            });
          }
        : undefined,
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
      combatApi,
      options.resolveCharacterId,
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

    if (options.enableVanillaNpcObserver !== false && options.mp && combatApi) {
      this.vanillaNpcObserver = new VanillaNpcObserver({
        mp: options.mp,
        world: options.world,
        combatApi,
        resolveCharacterId: options.resolveCharacterId,
        clock: this.clock,
        log: (m) => this.log.spawn(m),
        discoveryIntervalMs: options.vanillaDiscoveryIntervalMs ?? 1000,
        allowedCells: options.vanillaAllowedCells,
      });
    } else {
      this.vanillaNpcObserver = null;
    }

    if (options.autoStartTracker !== false) {
      this.start();
    }
  }

  start(): void {
    this.tracker.start();
    this.vanillaNpcObserver?.start();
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
    this.vanillaNpcObserver?.stop();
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
