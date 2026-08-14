import { toUnsignedFormId } from "../../../../shared/formIds";
import { UiEventNames } from "../../../../shared/UiEventNames";

function sendToClient(eventName: string, payload?: unknown): void {
  try {
    window.skyrimPlatform?.sendMessage("crows-ui", eventName, payload ?? null);
  } catch (err) {
    console.warn("[CROWS_UI] trade sendMessage failed", err);
  }
}

export const TradeApiClient = {
  request(targetActorId?: number, idempotencyKey?: string, targetCharacterId?: string): void {
    const actorId = toUnsignedFormId(targetActorId);
    const characterHint =
      typeof targetCharacterId === "string" && targetCharacterId.trim() && !targetCharacterId.startsWith("actor:")
        ? targetCharacterId.trim()
        : undefined;
    sendToClient(UiEventNames.TradeRequest, {
      ...(actorId > 0 ? { targetActorId: actorId } : {}),
      ...(characterHint ? { targetCharacterId: characterHint } : {}),
      idempotencyKey,
    });
  },
  accept(sessionId: string): void {
    sendToClient(UiEventNames.TradeAccept, { sessionId });
  },
  decline(sessionId: string): void {
    sendToClient(UiEventNames.TradeDecline, { sessionId });
  },
  get(sessionId: string): void {
    sendToClient(UiEventNames.TradeGet, { sessionId });
  },
  addItem(sessionId: string, itemId: string, quantity: number, revision: number): void {
    sendToClient(UiEventNames.TradeAdd, { sessionId, itemId, quantity, revision });
  },
  removeItem(sessionId: string, itemId: string, quantity: number | null, revision: number): void {
    sendToClient(UiEventNames.TradeRemove, { sessionId, itemId, quantity, revision });
  },
  confirm(sessionId: string, revision: number): void {
    sendToClient(UiEventNames.TradeConfirm, { sessionId, revision });
  },
  cancel(sessionId: string): void {
    sendToClient(UiEventNames.TradeCancel, { sessionId });
  },
  uiClosed(): void {
    sendToClient(UiEventNames.TradeUiClosed, { at: Date.now() });
  },
};
