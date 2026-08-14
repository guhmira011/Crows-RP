import {
  validateEventName,
  validateHudConnection,
  validateHudEconomy,
  validateHudIdentity,
  validateHudProgression,
  validateHudVitals,
  validateNotification,
  validatePing,
  validatePlayerHudState,
  validatePong,
  type ValidationResult,
} from "../../shared/schemas";
import { UiEventNames, type UiEventName } from "../../shared/UiEventNames";

export type UiEventHandler = (payload: unknown) => void;

export type UiEventBusLog = (entry: {
  level: "debug" | "info" | "warn" | "error";
  event?: string;
  message: string;
  error?: string;
}) => void;

function defaultValidate(eventName: UiEventName, payload: unknown): ValidationResult<unknown> {
  switch (eventName) {
    case UiEventNames.HudInit:
      return validatePlayerHudState(payload);
    case UiEventNames.HudIdentityUpdate:
      return validateHudIdentity(payload);
    case UiEventNames.HudVitalsUpdate:
      return validateHudVitals(payload);
    case UiEventNames.HudEconomyUpdate:
      return validateHudEconomy(payload);
    case UiEventNames.HudConnectionUpdate:
      return validateHudConnection(payload);
    case UiEventNames.NotificationShow:
      return validateNotification(payload);
    case UiEventNames.NotificationClear:
      if (payload === undefined || payload === null) return { ok: true, value: null };
      if (typeof payload === "string") return { ok: true, value: payload };
      if (typeof payload === "object" && payload !== null && "id" in payload) {
        const id = (payload as { id: unknown }).id;
        if (typeof id === "string") return { ok: true, value: id };
      }
      return { ok: false, error: "clear_id_invalid" };
    case UiEventNames.HudPing:
      return validatePing(payload);
    case UiEventNames.HudPong:
      return validatePong(payload);
    case UiEventNames.UiReady:
    case UiEventNames.UiShow:
    case UiEventNames.UiHide:
    case UiEventNames.HudRequestState:
    case UiEventNames.ProgressionAllocationOpen:
    case UiEventNames.ProgressionAllocationClose:
    case UiEventNames.ProgressionAllocationToggle:
    case UiEventNames.ProgressionRequest:
    case UiEventNames.ProgressionApply:
      return { ok: true, value: payload ?? null };
    case UiEventNames.ProgressionUpdate:
      return validateHudProgression(payload ?? {});
    case UiEventNames.ProgressionAllocateSkills: {
      if (!payload || typeof payload !== "object") return { ok: false, error: "allocations_invalid" };
      const allocations = (payload as { allocations?: unknown }).allocations;
      if (!allocations || typeof allocations !== "object") {
        return { ok: false, error: "allocations_invalid" };
      }
      return { ok: true, value: payload };
    }
    case UiEventNames.ProgressionAllocateVital: {
      if (!payload || typeof payload !== "object") return { ok: false, error: "vital_invalid" };
      const vital = (payload as { vital?: unknown }).vital;
      if (vital !== "Health" && vital !== "Magicka" && vital !== "Stamina") {
        return { ok: false, error: "vital_invalid" };
      }
      return { ok: true, value: payload };
    }
    case UiEventNames.TradeUpdate:
    case UiEventNames.TradeInvite:
    case UiEventNames.TradeError:
    case UiEventNames.TradeRequest:
    case UiEventNames.TradeAccept:
    case UiEventNames.TradeDecline:
    case UiEventNames.TradeAdd:
    case UiEventNames.TradeRemove:
    case UiEventNames.TradeConfirm:
    case UiEventNames.TradeCancel:
    case UiEventNames.TradeGet:
    case UiEventNames.TradeUiClosed:
    case UiEventNames.TradeHotkey:
    case UiEventNames.PlayerInteractOpen:
    case UiEventNames.PlayerInteractClose:
    case UiEventNames.PartyUpdate:
    case UiEventNames.PartyInvite:
    case UiEventNames.PartyError:
    case UiEventNames.PartyRequest:
    case UiEventNames.PartyAccept:
    case UiEventNames.PartyDecline:
    case UiEventNames.PartyLeave:
    case UiEventNames.PartyKick:
    case UiEventNames.PartyPromote:
    case UiEventNames.PartyDisband:
    case UiEventNames.PartyGet:
    case UiEventNames.PartyToggle:
    case UiEventNames.PartyClose:
      return { ok: true, value: payload ?? null };
    default:
      return { ok: false, error: "unknown_event" };
  }
}

/**
 * Event bus tipado para UI Crows.
 * - valida nome e payload
 * - evita handlers duplicados (mesma referência)
 * - unsubscribe
 * - captura erros de handler
 */
export class UiEventBus {
  private readonly handlers = new Map<UiEventName, Set<UiEventHandler>>();
  private readonly log: UiEventBusLog;
  private readonly validatePayload: (
    eventName: UiEventName,
    payload: unknown,
  ) => ValidationResult<unknown>;

  constructor(options?: {
    log?: UiEventBusLog;
    validatePayload?: (eventName: UiEventName, payload: unknown) => ValidationResult<unknown>;
  }) {
    this.log =
      options?.log ??
      ((e) => {
        const prefix = "[CROWS_UI]";
        const line = `${prefix} ${e.message}${e.event ? ` event=${e.event}` : ""}${
          e.error ? ` error=${e.error}` : ""
        }`;
        if (e.level === "error") console.error(line);
        else if (e.level === "warn") console.warn(line);
        else console.log(line);
      });
    this.validatePayload = options?.validatePayload ?? defaultValidate;
  }

  subscribe(eventName: string, handler: UiEventHandler): () => void {
    const nameCheck = validateEventName(eventName);
    if (!nameCheck.ok) {
      this.log({
        level: "warn",
        event: String(eventName),
        message: "subscribe rejected",
        error: nameCheck.error,
      });
      return () => undefined;
    }
    const name = nameCheck.value;
    let set = this.handlers.get(name);
    if (!set) {
      set = new Set();
      this.handlers.set(name, set);
    }
    if (set.has(handler)) {
      this.log({
        level: "debug",
        event: name,
        message: "duplicate handler ignored",
      });
      return () => this.unsubscribe(name, handler);
    }
    set.add(handler);
    return () => this.unsubscribe(name, handler);
  }

  unsubscribe(eventName: string, handler: UiEventHandler): void {
    const nameCheck = validateEventName(eventName);
    if (!nameCheck.ok) return;
    this.handlers.get(nameCheck.value)?.delete(handler);
  }

  emit(eventName: string, payload?: unknown): boolean {
    const nameCheck = validateEventName(eventName);
    if (!nameCheck.ok) {
      this.log({
        level: "warn",
        event: String(eventName),
        message: "emit rejected unknown event",
        error: nameCheck.error,
      });
      return false;
    }
    const name = nameCheck.value;
    const validated = this.validatePayload(name, payload);
    if (!validated.ok) {
      this.log({
        level: "warn",
        event: name,
        message: "payload rejected",
        error: validated.error,
      });
      return false;
    }
    const set = this.handlers.get(name);
    if (!set || set.size === 0) {
      this.log({ level: "debug", event: name, message: "emit no handlers" });
      return true;
    }
    for (const handler of [...set]) {
      try {
        handler(validated.value);
      } catch (err) {
        this.log({
          level: "error",
          event: name,
          message: "handler error",
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return true;
  }

  clear(): void {
    this.handlers.clear();
  }

  listenerCount(eventName: UiEventName): number {
    return this.handlers.get(eventName)?.size ?? 0;
  }
}
