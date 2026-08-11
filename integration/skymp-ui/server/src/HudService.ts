import type {
  HudConnectionChanged,
  HudEconomyChanged,
  HudIdentityChanged,
  HudProgressionChanged,
  HudVitalsChanged,
  PlayerHudState,
  UiNotification,
} from "../../shared/HudPayloads";
import { HudPacketValidator } from "./HudPacketValidator";
import { PlayerHudRepository } from "./PlayerHudRepository";
import { OfflineSessionRegistry } from "./OfflineSessionRegistry";
import type {
  CharacterApiClient,
  IEconomyHudProvider,
  IFactionProvider,
  IHungerProvider,
  IProfessionProvider,
} from "./providers";
import {
  DefaultHungerProvider,
  NullFactionProvider,
  NullProfessionProvider,
  ProvisionalEconomyHudProvider,
} from "./providers";
import { UiEventNames } from "../../shared/UiEventNames";

export type SkyMpServerApi = {
  sendCustomPacket(userId: number, jsonContent: string): void;
  on?: (event: string, handler: (...args: unknown[]) => void) => void;
  kick?: (userId: number) => void;
};

export type SessionBinding = {
  accountId: string;
  characterId: string;
  profileId: number;
  characterName?: string;
};

export type SessionLookup = {
  get(userId: number): SessionBinding | undefined;
};

export type HudServiceOptions = {
  svr: SkyMpServerApi;
  sessions: SessionLookup;
  api?: CharacterApiClient;
  profession?: IProfessionProvider;
  faction?: IFactionProvider;
  economy?: IEconomyHudProvider;
  hunger?: IHungerProvider;
  /** Feature: persistir/mostrar fome (default false). */
  hungerEnabled?: boolean;
  log?: (msg: string) => void;
  repository?: PlayerHudRepository;
};

/**
 * Fonte autoritativa do HUD no servidor.
 * Nunca aceita ouro/nível/profissão/facção vindos do cliente.
 */
export class HudService {
  private readonly repo: PlayerHudRepository;
  private readonly profession: IProfessionProvider;
  private readonly faction: IFactionProvider;
  private readonly economy: IEconomyHudProvider;
  private readonly hunger: IHungerProvider;
  private readonly hungerEnabled: boolean;
  private readonly log: (msg: string) => void;

  constructor(private readonly options: HudServiceOptions) {
    this.repo = options.repository ?? new PlayerHudRepository();
    this.profession = options.profession ?? new NullProfessionProvider();
    this.faction = options.faction ?? new NullFactionProvider();
    this.economy = options.economy ?? new ProvisionalEconomyHudProvider();
    this.hunger = options.hunger ?? new DefaultHungerProvider();
    this.hungerEnabled = options.hungerEnabled ?? false;
    this.log = options.log ?? ((m) => console.log(`[CROWS_HUD] ${m}`));
  }

  attach(): void {
    const mp = this.options.svr;
    if (!mp.on) return;

    mp.on("connect", (userId: unknown) => {
      const id = Number(userId);
      // Offline / sem auth: garante binding minimo para hud:init
      if (!this.options.sessions.get(id) && this.isEnsureableSessions()) {
        this.isEnsureableSessions()!.ensure(id);
        this.log(`connect ensure offline session userId=${id}`);
      }
    });

    mp.on("disconnect", (userId: unknown) => {
      const id = Number(userId);
      this.repo.remove(id);
      if (this.isEnsureableSessions()) {
        this.isEnsureableSessions()!.remove(id);
      }
      this.log(`disconnect userId=${id}`);
    });

    mp.on("customPacket", (userId: unknown, rawContent: unknown) => {
      void this.onCustomPacket(Number(userId), String(rawContent ?? ""));
    });

    this.log("HudService attached (customPacket + connect/disconnect)");
  }

  private isEnsureableSessions(): OfflineSessionRegistry | null {
    const s = this.options.sessions;
    if (s && typeof (s as OfflineSessionRegistry).ensure === "function") {
      return s as OfflineSessionRegistry;
    }
    return null;
  }

  async onCustomPacket(userId: number, rawContent: string): Promise<void> {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawContent) as Record<string, unknown>;
    } catch {
      this.log(`invalid json userId=${userId}`);
      return;
    }
    const type = String(parsed.customPacketType ?? "");
    const { customPacketType: _drop, ...content } = parsed;

    if (!HudPacketValidator.allowClientPacket(type)) {
      const gate = HudPacketValidator.rejectAuthoritativeClientMutation(type, content);
      if (!gate.ok) {
        this.log(`rejected client packet type=${type} error=${gate.error}`);
        return;
      }
      // vitals hint opcional na v1 — não aplicar hunger; health só se binding existir
      if (type === "hud:vitals:update") {
        const hint = gate.value as HudVitalsChanged;
        this.applyVitalsHint(userId, hint);
      }
      return;
    }

    if (type === UiEventNames.HudRequestState || type === UiEventNames.UiReady) {
      await this.sendInitialHudState(userId);
      return;
    }

    if (type === UiEventNames.HudPing) {
      const ping = HudPacketValidator.ping(content);
      if (!ping.ok) {
        this.log(`ping rejected error=${ping.error}`);
        return;
      }
      const nonce = (ping.value as { nonce: string }).nonce;
      this.send(userId, UiEventNames.HudPong, { nonce });
      this.log(`pong userId=${userId}`);
      return;
    }
  }

  async sendInitialHudState(userId: number): Promise<void> {
    let binding = this.options.sessions.get(userId);
    if (!binding && this.isEnsureableSessions()) {
      binding = this.isEnsureableSessions()!.ensure(userId);
    }
    if (!binding) {
      this.log(`sendInitialHudState no session userId=${userId}`);
      return;
    }

    let characterName = binding.characterName;
    if (!characterName && this.options.api) {
      const lookup = await this.options.api.lookupByProfileId(binding.profileId);
      if (lookup && lookup.characterId === binding.characterId) {
        characterName = lookup.characterName;
      } else if (lookup && lookup.characterId !== binding.characterId) {
        this.log(
          `userId↔characterId mismatch userId=${userId} expected=${binding.characterId} got=${lookup.characterId}`,
        );
        return;
      }
    }

    const profession = await this.profession.getProfession(binding.characterId);
    const faction = await this.faction.getFaction(binding.characterId);
    const gold = await this.economy.getGold(binding.characterId);
    const hunger = this.hungerEnabled
      ? await this.hunger.getHunger(binding.characterId)
      : 100;

    const state: PlayerHudState = {
      characterId: binding.characterId,
      characterName: characterName || "Desconhecido",
      level: 1,
      profession,
      faction,
      gold, // ProvisionalEconomyHudProvider → 0
      health: 100,
      maxHealth: 100,
      hunger,
      latencyMs: null,
      connectionStatus: "online",
      xp: 0,
      xpIntoLevel: 0,
      xpRequiredForNext: null,
    };

    this.repo.set(userId, {
      ...state,
      userId,
      accountId: binding.accountId,
      updatedAt: Date.now(),
    });

    this.send(userId, UiEventNames.HudInit, state);
    this.log(`hud:init sent userId=${userId} characterId=${binding.characterId}`);
  }

  updateIdentity(userId: number, payload: HudIdentityChanged): void {
    const v = HudPacketValidator.identity(payload);
    if (!v.ok) {
      this.log(`updateIdentity rejected error=${v.error}`);
      return;
    }
    const patched = this.repo.patch(userId, v.value as HudIdentityChanged);
    if (!patched) return;
    this.send(userId, UiEventNames.HudIdentityUpdate, v.value);
  }

  updateProgression(userId: number, payload: HudProgressionChanged): void {
    const patched = this.repo.patch(userId, {
      xp: payload.xp,
      xpIntoLevel: payload.xpIntoLevel,
      xpRequiredForNext: payload.xpRequiredForNext,
    });
    if (!patched) return;
    this.send(userId, UiEventNames.ProgressionUpdate, payload);
  }

  updateVitals(userId: number, payload: HudVitalsChanged): void {
    const v = HudPacketValidator.vitals(payload);
    if (!v.ok) {
      this.log(`updateVitals rejected error=${v.error}`);
      return;
    }
    const data = v.value as HudVitalsChanged;
    if (!this.hungerEnabled) delete data.hunger;
    const patched = this.repo.patch(userId, data);
    if (!patched) return;
    this.send(userId, UiEventNames.HudVitalsUpdate, data);
  }

  updateEconomy(userId: number, payload: HudEconomyChanged): void {
    const v = HudPacketValidator.economy(payload);
    if (!v.ok) {
      this.log(`updateEconomy rejected error=${v.error}`);
      return;
    }
    const patched = this.repo.patch(userId, v.value as HudEconomyChanged);
    if (!patched) return;
    this.send(userId, UiEventNames.HudEconomyUpdate, v.value);
  }

  updateConnection(userId: number, payload: HudConnectionChanged): void {
    const v = HudPacketValidator.connection(payload);
    if (!v.ok) {
      this.log(`updateConnection rejected error=${v.error}`);
      return;
    }
    const patched = this.repo.patch(userId, v.value as HudConnectionChanged);
    if (!patched) return;
    this.send(userId, UiEventNames.HudConnectionUpdate, v.value);
  }

  showNotification(userId: number, notification: UiNotification): void {
    const v = HudPacketValidator.notification(notification);
    if (!v.ok) {
      this.log(`notification rejected error=${v.error}`);
      return;
    }
    this.send(userId, UiEventNames.NotificationShow, v.value);
  }

  private applyVitalsHint(userId: number, hint: HudVitalsChanged): void {
    const current = this.repo.get(userId);
    if (!current) return;
    const maxHealth = hint.maxHealth ?? current.maxHealth;
    let health = hint.health ?? current.health;
    // Nunca aceitar vida acima do max conhecido no servidor
    if (health > maxHealth) health = maxHealth;
    if (health < 0) health = 0;
    this.updateVitals(userId, { health, maxHealth });
  }

  private send(userId: number, customPacketType: string, body: unknown): void {
    const json = JSON.stringify({ customPacketType, ...(body as object) });
    this.options.svr.sendCustomPacket(userId, json);
  }
}
