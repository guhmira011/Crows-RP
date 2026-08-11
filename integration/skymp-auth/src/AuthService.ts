import { GameTicketClient } from "./GameTicketClient";
import { PlayerSessionRegistry } from "./PlayerSessionRegistry";

/** Minimal mp surface used by the adapter (no inventing APIs). */
export type SkyMpApi = {
  onLoginAttempt?: (profileId: number) => boolean;
  kick: (userId: number) => void;
  on?: (event: string, handler: (...args: unknown[]) => void) => void;
  get?: (formId: number, propertyName: string) => unknown;
  getUserActor?: (userId: number) => number;
  getUserByActor?: (actorFormId: number) => number;
};

export type AuthServiceOptions = {
  apiBase: string;
  serviceKey: string;
  serverId: string;
  registry?: PlayerSessionRegistry;
  client?: GameTicketClient;
  log?: (msg: string) => void;
};

/**
 * Wires gamemode hooks without forking upstream.
 * Master-compat session consume happens in the backend; this module
 * validates profile mapping and tracks presence.
 */
export class AuthService {
  readonly registry: PlayerSessionRegistry;
  private readonly client: GameTicketClient;
  private readonly log: (msg: string) => void;
  private kickTimer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly options: AuthServiceOptions) {
    this.registry = options.registry ?? new PlayerSessionRegistry();
    this.client =
      options.client ??
      new GameTicketClient(options.apiBase, options.serviceKey);
    this.log = options.log ?? ((m) => console.log(`[skymp-auth] ${m}`));
  }

  attach(mp: SkyMpApi): void {
    mp.onLoginAttempt = (profileId: number) => {
      // Fail-closed if we cannot confirm mapping asynchronously is hard here
      // (hook is sync). We allow and enrich on connect/custom flows; reject
      // known-bad cached states.
      const existing = this.registry.getByProfileId(profileId);
      if (existing && existing.profileId !== profileId) {
        this.log(`onLoginAttempt reject profileId=${profileId}`);
        return false;
      }
      this.log(`onLoginAttempt allow profileId=${profileId}`);
      return true;
    };

    if (mp.on) {
      mp.on("disconnect", (userId: unknown) => {
        const id = Number(userId);
        const removed = this.registry.remove(id);
        this.log(`disconnect userId=${id} removed=${Boolean(removed)}`);
      });

      mp.on("connect", (userId: unknown) => {
        const id = Number(userId);
        this.log(`connect userId=${id}`);
        // Binding assíncrono: userId → profileId → characterId (necessário para combat XP).
        void this.tryBindUser(mp, id);
      });
    }

    // Poll admin kick hints from backend (Redis via service key).
    if (this.kickTimer) clearInterval(this.kickTimer);
    this.kickTimer = setInterval(() => {
      void this.processPendingKicks(mp);
      // Re-tenta bind de players online ainda sem characterId.
      void this.rebindOnlinePlayers(mp);
    }, 2000);
  }

  private resolveProfileIdForUser(mp: SkyMpApi, userId: number): number | null {
    try {
      if (typeof mp.getUserActor === "function" && typeof mp.get === "function") {
        const actorId = mp.getUserActor(userId);
        if (actorId) {
          const pid = mp.get(Number(actorId), "profileId");
          if (pid != null) return Number(pid);
        }
      }
      if (typeof mp.get !== "function") return null;
      const online = (mp.get(0, "onlinePlayers") as number[]) || [];
      for (const actorId of online) {
        const uid =
          typeof mp.getUserByActor === "function" ? mp.getUserByActor(Number(actorId)) : undefined;
        if (uid !== undefined && Number(uid) !== userId) continue;
        const pid = mp.get(Number(actorId), "profileId");
        if (pid != null && (uid !== undefined || online.length === 1)) return Number(pid);
      }
    } catch {
      /* ignore */
    }
    return null;
  }

  async tryBindUser(mp: SkyMpApi, userId: number): Promise<void> {
    if (this.registry.get(userId)) return;
    const profileId = this.resolveProfileIdForUser(mp, userId);
    if (profileId == null) {
      this.log(`tryBindUser userId=${userId} sem profileId ainda`);
      return;
    }
    const ok = await this.bindAfterAuth(userId, profileId);
    this.log(`tryBindUser userId=${userId} profileId=${profileId} ok=${ok}`);
  }

  async rebindOnlinePlayers(mp: SkyMpApi): Promise<void> {
    try {
      if (typeof mp.get !== "function") return;
      const online = (mp.get(0, "onlinePlayers") as number[]) || [];
      for (const actorId of online) {
        let userId: number | undefined;
        if (typeof mp.getUserByActor === "function") {
          const u = mp.getUserByActor(Number(actorId));
          if (typeof u === "number" && u >= 0) userId = u;
        }
        if (userId === undefined) continue;
        await this.tryBindUser(mp, userId);
      }
    } catch (err) {
      this.log(`rebindOnlinePlayers: ${String(err)}`);
    }
  }

  async processPendingKicks(mp: SkyMpApi): Promise<void> {
    try {
      const pending = await this.client.pendingKicks();
      for (const characterId of pending.characterIds || []) {
        this.kickCharacterIfOnline(mp, characterId);
      }
      for (const accountId of pending.accountIds || []) {
        this.kickAccountIfOnline(mp, accountId);
      }
    } catch (err) {
      this.log(`processPendingKicks: ${String(err)}`);
    }
  }

  async bindAfterAuth(
    userId: number,
    profileId: number,
  ): Promise<boolean> {
    try {
      const lookup = await this.client.lookupProfile(profileId);
      this.registry.set(userId, {
        accountId: lookup.accountId,
        characterId: lookup.characterId,
        profileId,
        characterName: lookup.characterName,
        connectedAt: Date.now(),
      });
      return true;
    } catch (err) {
      this.log(`bindAfterAuth failed: ${String(err)}`);
      return false;
    }
  }

  kickCharacterIfOnline(mp: SkyMpApi, characterId: string): void {
    const userId = this.registry.findUserIdByCharacter(characterId);
    if (userId !== undefined) {
      this.log(`kick characterId=${characterId} userId=${userId}`);
      mp.kick(userId);
      this.registry.remove(userId);
    }
  }

  kickAccountIfOnline(mp: SkyMpApi, accountId: string): void {
    const userId = this.registry.findUserIdByAccount(accountId);
    if (userId !== undefined) {
      this.log(`kick accountId=${accountId} userId=${userId}`);
      mp.kick(userId);
      this.registry.remove(userId);
    }
  }
}
