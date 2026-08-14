import {
  validateEventName,
  validateHudConnection,
  validateHudEconomy,
  validateHudIdentity,
  validateHudVitals,
  validateNotification,
  validatePlayerHudState,
} from "../../shared/schemas";
import { UiEventNames } from "../../shared/UiEventNames";
import { BRIDGE_QUEUE_MAX, BRIDGE_QUEUE_TTL_MS, LOG_PREFIX } from "./constants";
import type { QueuedUiEvent, SkyrimPlatformBrowser } from "./types";
import { UiEventBus, type UiEventHandler } from "./UiEventBus";

function validateOutbound(eventName: string, payload: unknown): { ok: boolean; error?: string } {
  const name = validateEventName(eventName);
  if (!name.ok) return { ok: false, error: name.error };

  switch (name.value) {
    case UiEventNames.HudInit: {
      const r = validatePlayerHudState(payload);
      return r.ok ? { ok: true } : { ok: false, error: r.error };
    }
    case UiEventNames.HudIdentityUpdate: {
      const r = validateHudIdentity(payload);
      return r.ok ? { ok: true } : { ok: false, error: r.error };
    }
    case UiEventNames.HudVitalsUpdate: {
      const r = validateHudVitals(payload);
      return r.ok ? { ok: true } : { ok: false, error: r.error };
    }
    case UiEventNames.HudEconomyUpdate: {
      const r = validateHudEconomy(payload);
      return r.ok ? { ok: true } : { ok: false, error: r.error };
    }
    case UiEventNames.HudConnectionUpdate: {
      const r = validateHudConnection(payload);
      return r.ok ? { ok: true } : { ok: false, error: r.error };
    }
    case UiEventNames.NotificationShow: {
      const r = validateNotification(payload);
      return r.ok ? { ok: true } : { ok: false, error: r.error };
    }
    case UiEventNames.NotificationClear:
    case UiEventNames.UiShow:
    case UiEventNames.UiHide:
    case UiEventNames.HudPong:
      return { ok: true };
    default:
      return { ok: true };
  }
}

/**
 * Bridge plugin ↔ Chromium.
 * Limita eventos, valida payloads, fila até ui:ready.
 * A UI NÃO pode chamar APIs arbitrárias do Skyrim Platform — só eventos allowlisted via bus.
 */
export class NetworkUiBridge {
  private uiReady = false;
  private queue: QueuedUiEvent[] = [];
  private latestHudInit: QueuedUiEvent | null = null;

  constructor(
    private readonly browser: SkyrimPlatformBrowser,
    private readonly bus: UiEventBus,
    private readonly log: (msg: string) => void = (m) => console.log(`${LOG_PREFIX.UI} ${m}`),
  ) {
    this.bus.subscribe(UiEventNames.UiReady, () => {
      this.onUiReady();
    });
  }

  isUiReady(): boolean {
    return this.uiReady;
  }

  emitToUi(eventName: string, payload?: unknown): void {
    const check = validateOutbound(eventName, payload);
    if (!check.ok) {
      this.log(`payload rejected event=${eventName} error=${check.error}`);
      return;
    }
    if (!this.uiReady) {
      this.queueUntilReady(eventName, payload);
      return;
    }
    this.dispatchToBrowser(eventName, payload);
  }

  onUiEvent(eventName: string, handler: UiEventHandler): () => void {
    return this.bus.subscribe(eventName, handler);
  }

  removeUiHandler(eventName: string, handler: UiEventHandler): void {
    this.bus.unsubscribe(eventName, handler);
  }

  /** Chamado quando a UI emite via browserMessage. */
  handleBrowserMessage(args: unknown[]): void {
    if (args[0] !== "crows-ui") return;
    const eventName = args[1];
    const payload = args[2];
    try {
      this.bus.emit(String(eventName), payload);
    } catch (err) {
      this.log(`browser bridge error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  queueUntilReady(eventName: string, payload?: unknown): void {
    const now = Date.now();
    this.pruneQueue(now);

    if (eventName === UiEventNames.HudInit) {
      this.latestHudInit = { eventName, payload, enqueuedAt: now };
      this.queue = this.queue.filter((e) => e.eventName !== UiEventNames.HudInit);
      this.queue.push(this.latestHudInit);
    } else {
      this.queue.push({ eventName, payload, enqueuedAt: now });
    }

    while (this.queue.length > BRIDGE_QUEUE_MAX) {
      this.queue.shift();
    }
  }

  getQueueLength(): number {
    return this.queue.length;
  }

  reset(): void {
    this.uiReady = false;
    this.queue = [];
    this.latestHudInit = null;
  }

  /** CEF recarregou: deixa de despachar até o próximo ui:ready para não perder overlays. */
  prepareForReload(): void {
    this.uiReady = false;
  }

  private onUiReady(): void {
    this.uiReady = true;
    this.log("ui:ready");
    this.pruneQueue(Date.now());

    const init = this.latestHudInit;
    const rest = this.queue.filter((e) => e.eventName !== UiEventNames.HudInit);
    this.queue = [];
    this.latestHudInit = null;

    if (init) this.dispatchToBrowser(init.eventName, init.payload);
    for (const item of rest) {
      this.dispatchToBrowser(item.eventName, item.payload);
    }
  }

  private pruneQueue(now: number): void {
    this.queue = this.queue.filter((e) => now - e.enqueuedAt <= BRIDGE_QUEUE_TTL_MS);
    if (this.latestHudInit && now - this.latestHudInit.enqueuedAt > BRIDGE_QUEUE_TTL_MS) {
      this.latestHudInit = null;
    }
  }

  private dispatchToBrowser(eventName: string, payload: unknown): void {
    try {
      const json = JSON.stringify(payload ?? null);
      const src = `window.__crowsUi&&window.__crowsUi.emit(${JSON.stringify(eventName)},${json});`;
      this.browser.executeJavaScript(src);
    } catch (err) {
      this.log(`emitToUi failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
