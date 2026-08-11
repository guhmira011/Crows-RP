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
  /** Loot no cadáver (E). Se omitido, monstro nasce sem inventário. */
  loot?: ZoneLootConfig;
}

export interface LootTableEntry {
  baseFormId: number;
  weight: number;
  countMin: number;
  countMax: number;
  label?: string;
}

export interface ZoneLootConfig {
  /** Quantidade de stacks/itens distintos no cadáver (inclusive). */
  countMin: number;
  countMax: number;
  entries: LootTableEntry[];
}

export interface InventoryEntry {
  baseId: number;
  count: number;
}

export interface MonsterTemplate {
  templateId: string;
  displayName: string;
  baseFormId: number;
  baseFormDesc: string;
  /** Espelho documental — XP autoritativo fica no backend (combat_xp_rewards). */
  baseXp?: number;
  xpPerLevel?: number;
}

export interface CrowsMobMeta {
  spawnedByCrows: true;
  monsterId: string;
  templateId: string;
  level: number;
  zoneId: string;
  tier?: string;
  lootTable?: string;
}

export interface SpawnedMonster {
  monsterId: string;
  formId: number;
  templateId: string;
  level: number;
  position: Vec3;
  /** true após edge alive→dead reportado (evita reenvio local). */
  deathReported?: boolean;
  /** Snapshot de inventário nativo no spawn (DEBUG / baseline). */
  inventoryAtSpawn?: InventoryEntry[];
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
  /** Define inventário do monstro (habilita loot com E no cadáver). */
  setMonsterInventory?(formId: number, entries: InventoryEntry[]): void;
  /** Lê inventário atual (testes / debug). */
  getMonsterInventory?(formId: number): InventoryEntry[] | undefined;
  /** Metadata Crows para corpse loot seletivo (`private.crowsMob`). */
  setCrowsMobMeta?(formId: number, meta: CrowsMobMeta): void;
  getCrowsMobMeta?(formId: number): CrowsMobMeta | undefined;
}
