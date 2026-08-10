export type Vec3 = [number, number, number];

export type EncounterState =
  | "CREATED"
  | "SPAWNING"
  | "ACTIVE"
  | "DESPAWN_PENDING"
  | "DESPAWNED";

export interface SpawnPointConfig {
  id: string;
  position: Vec3;
  weight: number;
  enabled: boolean;
}

export interface SpawnTableEntry {
  templateId: string;
  weight: number;
}

export interface CountDistributionEntry {
  count: number;
  weight: number;
}

export interface LevelRange {
  min: number;
  max: number;
}

export interface ZoneConfig {
  regionName: string;
  zoneId: string;
  worldSpace: string;
  center: Vec3;
  activationRadius: number;
  retentionRadius: number;
  despawnSeconds: number;
  /** Cooldown no spawn point após sair da zona / despawn normal. */
  respawnSeconds: number;
  /** Segundos após limpar o pack (todos mortos) até remover corpos e respawnar, com jogador ainda na zona. */
  clearRespawnSeconds: number;
  maxAlive: number;
  maxEncounters: number;
  minimumEncounterDistance: number;
  groupingDistance: number;
  levelRange: LevelRange;
  levelVariance: number;
  trackerIntervalMs: number;
  countDistribution: CountDistributionEntry[];
  spawnPoints: SpawnPointConfig[];
  spawnTable: SpawnTableEntry[];
}

export interface MonsterTemplate {
  templateId: string;
  displayName: string;
  baseFormId: number;
  baseFormDesc: string;
}

export interface SpawnedMonster {
  monsterId: string;
  formId: number;
  templateId: string;
  level: number;
  position: Vec3;
}

export interface EncounterPlayer {
  userId: number;
  actorId: number;
  level: number;
  joinedAt: number;
}

export interface Encounter {
  encounterId: string;
  zoneId: string;
  spawnPointId: string;
  state: EncounterState;
  spawnTime: number;
  lastActivityAt: number;
  players: Map<number, EncounterPlayer>;
  monsters: SpawnedMonster[];
  despawnTimerEndsAt: number | null;
  /** Timer após wipe do pack (todos mortos) com jogadores ainda presentes. */
  clearTimerEndsAt: number | null;
  center: Vec3;
}

export interface PlayerSnapshot {
  userId: number;
  actorId: number;
  position: Vec3;
  worldSpace: string;
  level: number;
  online: boolean;
}

export interface PlayerZoneState {
  userId: number;
  zoneId: string | null;
  position: Vec3;
  level: number;
  actorId: number;
}

export type ZoneTrackerEvent =
  | { type: "PlayerEnteredZone"; userId: number; zoneId: string; position: Vec3; level: number; actorId: number }
  | { type: "PlayerLeftZone"; userId: number; zoneId: string; position: Vec3 }
  | { type: "PlayerMovedInsideZone"; userId: number; zoneId: string; position: Vec3; level: number; actorId: number };

export interface Clock {
  now(): number;
}

export interface RandomSource {
  next(): number;
}

export interface SpawnRequest {
  templateId: string;
  baseFormId: number;
  position: Vec3;
  worldSpace: string;
  level: number;
  angleZ?: number;
}

export interface WorldAdapter {
  listOnlinePlayers(): PlayerSnapshot[];
  getPlayer(userId: number): PlayerSnapshot | undefined;
  spawnMonster(request: SpawnRequest): number;
  despawnMonster(formId: number): void;
  setMonsterPosition?(formId: number, position: Vec3, worldSpace: string): void;
  /** true se o ator está morto; false se vivo; undefined se desconhecido. */
  isMonsterDead?(formId: number): boolean | undefined;
}
