/**
 * SkyMP não abre inventário de NPC_ morto (ProcessActivateNormal só trata CONT/ACTI/FURN)
 * e TakeItem exige occupant (só setado em CONT).
 *
 * Workaround sem fork: proxy CONT no cadáver + Activate nativo do baú.
 */

export const LOOT_OPEN_CORPSE_PACKET = "loot:openCorpse";

/** Barrel01 — base CONT vanilla estável; inventário é sobrescrito após EnsureBaseContainerAdded. */
export const DEFAULT_CORPSE_LOOT_PROXY_BASE_ID = 0x000af6ae;

export const CROWS_CORPSE_PROXY_PROP = "private.crowsCorpseLootProxy";

export type InventoryDump = { entries?: Array<{ baseId?: number; count?: number }> };

export interface CorpseLootOpenerMp {
  get?: (formId: number, propertyName: string) => unknown;
  set?: (formId: number, propertyName: string, value: unknown) => void;
  place?: (baseFormId: number) => number;
  getUserByActor?: (actorFormId: number) => number;
  sendCustomPacket?: (userId: number, jsonContent: string) => void;
}

export interface CorpseLootOpenerOptions {
  mp: CorpseLootOpenerMp;
  proxyBaseId?: number;
  log?: (message: string) => void;
}

export class CorpseLootOpener {
  private readonly mp: CorpseLootOpenerMp;
  private readonly proxyBaseId: number;
  private readonly log: (message: string) => void;
  /** corpseFormId → proxyContFormId */
  private readonly proxies = new Map<number, number>();
  /** proxyContFormId → inventário autoritativo a forçar pós-EnsureBaseContainerAdded */
  private readonly pendingInventory = new Map<number, InventoryDump>();
  /** Debounce: evita flood de place/packet a cada tecla E. */
  private readonly lastOpenAt = new Map<number, number>();
  private readonly openDebounceMs = 1200;

  constructor(options: CorpseLootOpenerOptions) {
    this.mp = options.mp;
    this.proxyBaseId =
      Number(options.proxyBaseId) > 0
        ? Number(options.proxyBaseId)
        : Number(process.env.CORPSE_LOOT_PROXY_BASE_ID || 0) ||
          DEFAULT_CORPSE_LOOT_PROXY_BASE_ID;
    this.log = options.log || ((m) => console.log(`[CROWS_LOOT] ${m}`));
  }

  /** true se o formId é um baú proxy de cadáver. */
  isProxy(formId: number): boolean {
    for (const id of this.proxies.values()) {
      if (id === formId) return true;
    }
    try {
      const raw = this.mp.get?.(formId, CROWS_CORPSE_PROXY_PROP);
      return Boolean(raw && typeof raw === "object");
    } catch {
      return false;
    }
  }

  /**
   * Chamado no Activate permitido de um Corpse: move inventário para CONT e
   * pede ao cliente para Activate o baú (fluxo nativo OpenContainer+occupant).
   */
  openFromCorpse(casterActorId: number, corpseFormId: number): boolean {
    if (!this.mp.place || !this.mp.set || !this.mp.get) {
      this.log("corpse open abort: mp.place/get/set indisponível");
      return false;
    }

    const now = Date.now();
    const last = this.lastOpenAt.get(corpseFormId) || 0;
    if (now - last < this.openDebounceMs) {
      return true;
    }
    this.lastOpenAt.set(corpseFormId, now);

    const proxyId = this.ensureProxy(corpseFormId);
    if (!proxyId) return false;

    const inv = this.readInventory(corpseFormId);
    this.pendingInventory.set(proxyId, inv);
    this.mp.set(proxyId, "inventory", inv);
    // Evita dupe: fonte autoritativa passa a ser o proxy enquanto estiver aberto/lootável.
    this.mp.set(corpseFormId, "inventory", { entries: [] });

    let userId: number | undefined;
    try {
      userId = this.mp.getUserByActor?.(casterActorId);
    } catch {
      userId = undefined;
    }
    if (userId == null || userId < 0 || typeof this.mp.sendCustomPacket !== "function") {
      this.log(
        `corpse open abort: userId inválido caster=0x${Number(casterActorId).toString(16)}`,
      );
      return false;
    }

    const packet = JSON.stringify({
      customPacketType: LOOT_OPEN_CORPSE_PACKET,
      target: proxyId,
    });

    const send = (attempt: number) => {
      try {
        this.mp.sendCustomPacket?.(Number(userId), packet);
        this.log(
          `corpse_open_proxy corpse=0x${corpseFormId.toString(16)} proxy=0x${proxyId.toString(16)} userId=${userId} attempt=${attempt}`,
        );
      } catch (err) {
        this.log(
          `sendCustomPacket falhou attempt=${attempt}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    };

    // Delay: deixa CreateActor do CONT chegar no cliente antes do Activate.
    send(1);
    setTimeout(() => send(2), 300);
    setTimeout(() => send(3), 800);

    // Também tenta o mesmo sendCustomPacket via HUD global (mesmo canal dos pings).
    try {
      const hud = (globalThis as { __crowsHud?: { showNotification?: (u: number, n: { message: string }) => void } }).__crowsHud;
      // Notificação curta só para confirmar no cliente que o server processou o loot.
      if (hud && typeof hud.showNotification === "function") {
        setTimeout(() => {
          try {
            hud.showNotification?.(Number(userId), {
              message: "Abrindo inventário...",
            });
          } catch {
            /* ignore */
          }
        }, 50);
      }
    } catch {
      /* ignore */
    }

    return true;
  }

  /**
   * Após Activate de um CONT proxy: regrava inventário (EnsureBaseContainerAdded
   * do baú vanilla pode poluir na 1ª abertura).
   */
  scheduleInventoryRepair(proxyFormId: number): void {
    const inv = this.pendingInventory.get(proxyFormId);
    if (!inv || !this.mp.set) return;

    const apply = () => {
      try {
        this.mp.set?.(proxyFormId, "inventory", inv);
        this.pendingInventory.delete(proxyFormId);
      } catch {
        // ignore
      }
    };

    if (typeof setImmediate === "function") {
      setImmediate(apply);
    } else {
      setTimeout(apply, 0);
    }
  }

  private ensureProxy(corpseFormId: number): number | null {
    const existing = this.proxies.get(corpseFormId);
    if (existing && this.alive(existing)) return existing;

    let proxyId: number;
    try {
      proxyId = Number(this.mp.place!(this.proxyBaseId));
    } catch (err) {
      this.log(
        `mp.place proxy falhou: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
    if (!(proxyId > 0)) return null;

    this.placeAtCorpse(proxyId, corpseFormId);
    try {
      this.mp.set?.(proxyId, CROWS_CORPSE_PROXY_PROP, {
        corpseFormId,
        spawnedAt: Date.now(),
      });
    } catch {
      // ignore
    }

    this.proxies.set(corpseFormId, proxyId);
    return proxyId;
  }

  private placeAtCorpse(proxyId: number, corpseFormId: number): void {
    try {
      const loc = this.mp.get?.(corpseFormId, "locationalData");
      if (loc && typeof loc === "object") {
        this.mp.set?.(proxyId, "locationalData", loc);
        return;
      }
    } catch {
      // fall through
    }

    try {
      const pos = this.mp.get?.(corpseFormId, "pos");
      const world = this.mp.get?.(corpseFormId, "worldOrCellDesc");
      if (Array.isArray(pos) && pos.length >= 3 && typeof world === "string") {
        this.mp.set?.(proxyId, "locationalData", {
          cellOrWorldDesc: world,
          pos,
          rot: [0, 0, 0],
        });
      }
    } catch {
      // ignore
    }
  }

  private readInventory(formId: number): InventoryDump {
    try {
      const raw = this.mp.get?.(formId, "inventory");
      if (raw && typeof raw === "object") {
        const entries = Array.isArray((raw as InventoryDump).entries)
          ? (raw as InventoryDump).entries!.map((e) => ({
              baseId: Number(e?.baseId) || 0,
              count: Number(e?.count) || 0,
            }))
          : [];
        return { entries: entries.filter((e) => e.baseId > 0 && e.count > 0) };
      }
    } catch {
      // ignore
    }
    return { entries: [] };
  }

  private alive(formId: number): boolean {
    try {
      const t = this.mp.get?.(formId, "type");
      return typeof t === "string" && t.length > 0;
    } catch {
      return false;
    }
  }
}
