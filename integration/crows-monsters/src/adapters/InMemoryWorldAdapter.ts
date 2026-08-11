import type {
  CrowsMobMeta,
  InventoryEntry,
  PlayerSnapshot,
  SpawnRequest,
  Vec3,
  WorldAdapter,
} from "../types";

export interface InMemoryMonster {
  formId: number;
  templateId: string;
  position: Vec3;
  worldSpace: string;
  level: number;
  isDead: boolean;
  inventory: InventoryEntry[];
  crowsMob?: CrowsMobMeta;
}

/**
 * In-memory world for unit tests — no SkyMP dependency.
 */
export class InMemoryWorldAdapter implements WorldAdapter {
  private nextFormId = 0xff100000;
  readonly monsters = new Map<number, InMemoryMonster>();
  readonly players = new Map<number, PlayerSnapshot>();
  /** Contador para testes — spawn não deve chamar setMonsterInventory na fase 1. */
  setMonsterInventoryCalls = 0;

  setPlayer(player: PlayerSnapshot): void {
    this.players.set(player.userId, { ...player, position: [...player.position] as Vec3 });
  }

  removePlayer(userId: number): void {
    this.players.delete(userId);
  }

  movePlayer(userId: number, position: Vec3, worldSpace?: string): void {
    const p = this.players.get(userId);
    if (!p) return;
    p.position = [...position] as Vec3;
    if (worldSpace) p.worldSpace = worldSpace;
  }

  listOnlinePlayers(): PlayerSnapshot[] {
    return [...this.players.values()].filter((p) => p.online);
  }

  getPlayer(userId: number): PlayerSnapshot | undefined {
    return this.players.get(userId);
  }

  spawnMonster(request: SpawnRequest): number {
    const formId = this.nextFormId++;
    this.monsters.set(formId, {
      formId,
      templateId: request.templateId,
      position: [...request.position] as Vec3,
      worldSpace: request.worldSpace,
      level: request.level,
      isDead: false,
      inventory: [],
    });
    return formId;
  }

  setMonsterInventory(formId: number, entries: InventoryEntry[]): void {
    this.setMonsterInventoryCalls += 1;
    const m = this.monsters.get(formId);
    if (!m) return;
    m.inventory = entries.map((e) => ({ baseId: e.baseId, count: e.count }));
  }

  getMonsterInventory(formId: number): InventoryEntry[] | undefined {
    const m = this.monsters.get(formId);
    if (!m) return undefined;
    return m.inventory.map((e) => ({ ...e }));
  }

  setCrowsMobMeta(formId: number, meta: CrowsMobMeta): void {
    const m = this.monsters.get(formId);
    if (!m) return;
    m.crowsMob = { ...meta, spawnedByCrows: true };
  }

  getCrowsMobMeta(formId: number): CrowsMobMeta | undefined {
    const m = this.monsters.get(formId);
    return m?.crowsMob ? { ...m.crowsMob } : undefined;
  }

  despawnMonster(formId: number): void {
    this.monsters.delete(formId);
  }

  setMonsterPosition(formId: number, position: Vec3, worldSpace: string): void {
    const m = this.monsters.get(formId);
    if (!m) return;
    m.position = [...position] as Vec3;
    m.worldSpace = worldSpace;
  }

  killMonster(formId: number): void {
    const m = this.monsters.get(formId);
    if (m) m.isDead = true;
  }

  isMonsterDead(formId: number): boolean | undefined {
    const m = this.monsters.get(formId);
    if (!m) return undefined;
    return m.isDead;
  }
}
