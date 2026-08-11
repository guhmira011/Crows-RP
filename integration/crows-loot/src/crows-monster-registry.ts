/**
 * Registro server-side de mobs spawnados pelo Crows-monsters.
 * Espelha `private.crowsMob` em memória para o WorldLootGuard
 * (e funciona em testes sem mp.set).
 */

export interface CrowsMobMeta {
  spawnedByCrows: true;
  monsterId: string;
  templateId: string;
  level: number;
  zoneId: string;
  tier?: string;
  lootTable?: string;
  /** Snapshot de inventário no spawn (DEBUG / baseline nativo). */
  inventoryAtSpawn?: Array<{ baseId: number; count: number }>;
}

const PROP = "private.crowsMob";

export interface CrowsMobMpApi {
  get?: (formId: number, propertyName: string) => unknown;
  set?: (formId: number, propertyName: string, value: unknown) => void;
}

export class CrowsMonsterRegistry {
  private readonly byFormId = new Map<number, CrowsMobMeta>();

  constructor(private readonly mp?: CrowsMobMpApi) {}

  register(formId: number, meta: CrowsMobMeta): void {
    const normalized: CrowsMobMeta = {
      spawnedByCrows: true,
      monsterId: String(meta.monsterId),
      templateId: String(meta.templateId),
      level: Number(meta.level) || 1,
      zoneId: String(meta.zoneId || ""),
      tier: meta.tier,
      lootTable: meta.lootTable,
      inventoryAtSpawn: meta.inventoryAtSpawn,
    };
    this.byFormId.set(Number(formId), normalized);
    try {
      this.mp?.set?.(Number(formId), PROP, normalized);
    } catch {
      // metadata best-effort
    }
  }

  unregister(formId: number): void {
    this.byFormId.delete(Number(formId));
  }

  get(formId: number): CrowsMobMeta | undefined {
    const cached = this.byFormId.get(Number(formId));
    if (cached) return cached;
    try {
      const raw = this.mp?.get?.(Number(formId), PROP) as CrowsMobMeta | undefined;
      if (raw && raw.spawnedByCrows === true) {
        this.byFormId.set(Number(formId), raw);
        return raw;
      }
    } catch {
      // ignore
    }
    return undefined;
  }

  isCrowsMonster(formId: number): boolean {
    return this.get(formId)?.spawnedByCrows === true;
  }

  /** Leitura direta da prop privada (sem cache). */
  static readFromMp(mp: CrowsMobMpApi | undefined, formId: number): CrowsMobMeta | undefined {
    try {
      const raw = mp?.get?.(Number(formId), PROP) as CrowsMobMeta | undefined;
      if (raw && raw.spawnedByCrows === true) return raw;
    } catch {
      // ignore
    }
    return undefined;
  }
}

export { PROP as CROWS_MOB_PROP };
