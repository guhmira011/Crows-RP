import type { PlayerHudState, HudVitalsChanged } from "../../shared/HudPayloads";
import { UiEventNames } from "../../shared/UiEventNames";
import { HEALTH_POLL_MS, LOG_PREFIX } from "./constants";
import type { NetworkUiBridge } from "./NetworkUiBridge";
import type { SkyrimPlatformApi } from "./types";

/**
 * Controla fluxo HUD no plugin cliente.
 * Cliente NÃO é fonte de verdade para ouro/nível/profissão/facção.
 */
export class HudController {
  private lastHealth: number | null = null;
  private lastMaxHealth: number | null = null;
  private healthTimer: ReturnType<typeof setInterval> | null = null;
  private features = {
    hud: true,
    hunger: false,
  };

  constructor(
    private readonly sp: SkyrimPlatformApi,
    private readonly bridge: NetworkUiBridge,
    private readonly sendToServer: (customPacketType: string, body: Record<string, unknown>) => void,
    private readonly log: (msg: string) => void = (m) => console.log(`${LOG_PREFIX.HUD} ${m}`),
  ) {}

  setFeatures(features: { hud?: boolean; hunger?: boolean }): void {
    if (features.hud !== undefined) this.features.hud = features.hud;
    if (features.hunger !== undefined) this.features.hunger = features.hunger;
  }

  start(): void {
    this.bridge.onUiEvent(UiEventNames.UiReady, () => {
      this.log("UI initialized / ui:ready → requestState");
      this.requestInitialState();
    });

    this.healthTimer = setInterval(() => this.pollHealth(), HEALTH_POLL_MS);
    this.log("HudController started");
  }

  stop(): void {
    if (this.healthTimer) clearInterval(this.healthTimer);
    this.healthTimer = null;
  }

  requestInitialState(): void {
    this.sendToServer(UiEventNames.HudRequestState, {});
  }

  applyInit(state: PlayerHudState): void {
    if (!this.features.hud) return;
    this.log("hud:init received");
    this.bridge.emitToUi(UiEventNames.HudInit, state);
  }

  applyIdentity(payload: unknown): void {
    this.bridge.emitToUi(UiEventNames.HudIdentityUpdate, payload);
  }

  applyVitals(payload: unknown): void {
    this.bridge.emitToUi(UiEventNames.HudVitalsUpdate, payload);
  }

  applyEconomy(payload: unknown): void {
    // Cliente nunca origina economy — só reencaminha do servidor
    this.bridge.emitToUi(UiEventNames.HudEconomyUpdate, payload);
  }

  applyConnection(payload: unknown): void {
    this.bridge.emitToUi(UiEventNames.HudConnectionUpdate, payload);
  }

  show(): void {
    this.bridge.emitToUi(UiEventNames.UiShow, null);
    this.log("UI shown");
  }

  hide(): void {
    this.bridge.emitToUi(UiEventNames.UiHide, null);
    this.log("UI hidden");
  }

  onDisconnect(): void {
    this.applyConnection({ latencyMs: null, connectionStatus: "offline" });
    this.hide();
  }

  /**
   * Polling leve de vida do ator local (≤5 Hz).
   * Risco: valor client-side até sync autoritativa existir.
   * Ver docs/HUD_EVENT_CONTRACT.md.
   */
  private pollHealth(): void {
    if (!this.features.hud) return;
    try {
      const player = this.sp.Game?.getPlayer?.();
      if (!player) return;
      const health = player.getActorValue("Health");
      const maxHealth = player.getActorValueMax("Health");
      if (
        this.lastHealth !== null &&
        this.lastMaxHealth !== null &&
        health === this.lastHealth &&
        maxHealth === this.lastMaxHealth
      ) {
        return;
      }
      this.lastHealth = health;
      this.lastMaxHealth = maxHealth;
      const vitals: HudVitalsChanged = { health, maxHealth };
      // v1: health é parcialmente client-side (ator local). Documentado em HUD_EVENT_CONTRACT.md.
      // Não enviar como fonte de verdade ao servidor nesta etapa.
      this.bridge.emitToUi(UiEventNames.HudVitalsUpdate, vitals);
    } catch (err) {
      this.log(`health poll error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
