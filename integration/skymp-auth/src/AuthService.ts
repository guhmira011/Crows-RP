import { GameTicketClient } from "./GameTicketClient";
import { PlayerSessionRegistry } from "./PlayerSessionRegistry";

/** Minimal mp surface used by the adapter (no inventing APIs). */
export type SkyMpApi = {
  onLoginAttempt?: (profileId: number) => boolean;
  kick: (userId: number) => void;
  on?: (event: string, handler: (...args: unknown[]) => void) => void;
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
        this.log(`connect userId=${Number(userId)}`);
      });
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
      mp.kick(userId);
      this.registry.remove(userId);
    }
  }
}
