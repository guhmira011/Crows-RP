/**
 * Cliente HTTP Backend ← gamemode para inventário autoritativo.
 */

export type FetchLike = (
  input: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface InventoryBackendClient {
  registerDungeonRewards(payload: {
    dungeonId: string;
    generation: number;
    lootSeed?: number | null;
    idempotencyKey: string;
    containers: Array<{
      containerId: number | string;
      items: Array<{ baseId: number; count: number; baseFormDesc?: string }>;
    }>;
  }): Promise<{
    ok: boolean;
    idempotentReplay?: boolean;
    containers?: Array<{
      containerId: number | string;
      items: Array<{ baseId: number; count: number }>;
    }>;
  } | null>;
  takeContainer(payload: {
    characterId?: string;
    profileId?: number;
    containerId: string | number;
    dungeonId: string;
    generation: number;
    dungeonState?: string;
    baseId: number;
    count: number;
    idempotencyKey: string;
  }): Promise<{
    ok: boolean;
    status?: string;
    errorCode?: string | null;
    playerInventory?: Array<{ baseId: number; count: number }>;
    containerInventory?: Array<{ baseId: number; count: number }>;
  } | null>;
}

export interface HttpInventoryBackendOptions {
  apiBase: string;
  serviceKey: string;
  fetchImpl?: FetchLike;
  log?: (message: string) => void;
}

export function createHttpInventoryBackend(
  options: HttpInventoryBackendOptions,
): InventoryBackendClient {
  const base = options.apiBase.replace(/\/$/, "");
  const fetchImpl = options.fetchImpl ?? (globalThis.fetch as FetchLike | undefined);
  const log = options.log ?? (() => undefined);

  async function post(path: string, body: Record<string, unknown>): Promise<unknown | null> {
    if (typeof fetchImpl !== "function") {
      log("inventory api: fetch indisponível");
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
        log(`inventory api ${path} HTTP ${res.status}`);
        try {
          return await res.json();
        } catch {
          return null;
        }
      }
      return await res.json();
    } catch (e) {
      log(`inventory api ${path} erro: ${e}`);
      return null;
    }
  }

  return {
    async registerDungeonRewards(payload) {
      const data = (await post("/internal/v1/game/inventory/dungeon-rewards", {
        dungeonId: payload.dungeonId,
        generation: payload.generation,
        lootSeed: payload.lootSeed ?? null,
        idempotencyKey: payload.idempotencyKey,
        containers: payload.containers,
      })) as { ok?: boolean } | null;
      if (!data || data.ok === false) return null;
      return data as {
        ok: boolean;
        idempotentReplay?: boolean;
        containers?: Array<{
          containerId: number | string;
          items: Array<{ baseId: number; count: number }>;
        }>;
      };
    },
    async takeContainer(payload) {
      const data = (await post("/internal/v1/game/inventory/container-take", {
        characterId: payload.characterId,
        profileId: payload.profileId,
        containerId: String(payload.containerId),
        dungeonId: payload.dungeonId,
        generation: payload.generation,
        dungeonState: payload.dungeonState,
        baseId: payload.baseId,
        count: payload.count,
        idempotencyKey: payload.idempotencyKey,
      })) as {
        ok?: boolean;
        status?: string;
        errorCode?: string | null;
        playerInventory?: Array<{ baseId: number; count: number }>;
        containerInventory?: Array<{ baseId: number; count: number }>;
      } | null;
      if (!data) return null;
      return {
        ok: Boolean(data.ok),
        status: data.status,
        errorCode: data.errorCode,
        playerInventory: data.playerInventory,
        containerInventory: data.containerInventory,
      };
    },
  };
}
