/**
 * Cliente HTTP mínimo Backend ← gamemode para combate/XP.
 * Nunca envia amount de XP — só identidade do spawn e do killer.
 */
export type CombatApiClient = {
  registerSpawn(payload: {
    spawnId: string;
    templateId?: string;
    level: number;
    encounterId?: string;
    zoneId?: string;
    baseFormDesc?: string;
    referenceFormDesc?: string;
    cellDesc?: string;
  }): Promise<void>;
  reportKill(payload: {
    spawnId: string;
    killerCharacterId: string;
    templateId?: string;
    monsterLevel?: number;
    encounterId?: string;
    baseFormDesc?: string;
    referenceFormDesc?: string;
    cellDesc?: string;
    killerActorFormId?: number;
  }): Promise<{ awarded: boolean; amount: number; idempotentReplay: boolean; reason?: string } | null>;
};

export type FetchLike = (
  input: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface HttpCombatApiOptions {
  apiBase: string;
  serviceKey: string;
  fetchImpl?: FetchLike;
  log?: (message: string) => void;
}

export function createHttpCombatApi(options: HttpCombatApiOptions): CombatApiClient {
  const base = options.apiBase.replace(/\/$/, "");
  const fetchImpl = options.fetchImpl ?? (globalThis.fetch as FetchLike | undefined);
  const log = options.log ?? (() => undefined);

  async function post(path: string, body: Record<string, unknown>): Promise<unknown | null> {
    if (typeof fetchImpl !== "function") {
      log("combat api: fetch indisponível");
      return null;
    }
    try {
      const res = await fetchImpl(`${base}${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Service-Key": options.serviceKey,
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        log(`combat api ${path} HTTP ${res.status}`);
        return null;
      }
      return await res.json();
    } catch (e) {
      log(`combat api ${path} erro: ${e}`);
      return null;
    }
  }

  return {
    async registerSpawn(payload) {
      await post("/internal/v1/game/combat/spawn", {
        spawnId: payload.spawnId,
        templateId: payload.templateId,
        level: payload.level,
        encounterId: payload.encounterId,
        zoneId: payload.zoneId,
        baseFormDesc: payload.baseFormDesc,
        referenceFormDesc: payload.referenceFormDesc,
        cellDesc: payload.cellDesc,
      });
    },
    async reportKill(payload) {
      const raw = await post("/internal/v1/game/combat/kill", {
        spawnId: payload.spawnId,
        killerCharacterId: payload.killerCharacterId,
        templateId: payload.templateId,
        monsterLevel: payload.monsterLevel,
        encounterId: payload.encounterId,
        baseFormDesc: payload.baseFormDesc,
        referenceFormDesc: payload.referenceFormDesc,
        cellDesc: payload.cellDesc,
        killerActorFormId: payload.killerActorFormId,
      });
      if (!raw || typeof raw !== "object") return null;
      const o = raw as Record<string, unknown>;
      return {
        awarded: Boolean(o.awarded),
        amount: Number(o.amount ?? 0),
        idempotentReplay: Boolean(o.idempotentReplay),
        reason: typeof o.reason === "string" ? o.reason : undefined,
      };
    },
  };
}

/** No-op para testes offline. */
export function createNullCombatApi(): CombatApiClient {
  return {
    async registerSpawn() {},
    async reportKill() {
      return { awarded: false, amount: 0, idempotentReplay: false };
    },
  };
}
