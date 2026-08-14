import { toUnsignedFormId } from "../../../../shared/formIds";
import { UiEventNames } from "../../../../shared/UiEventNames";

function sendToClient(eventName: string, payload?: unknown): void {
  try {
    window.skyrimPlatform?.sendMessage("crows-ui", eventName, payload ?? null);
  } catch (err) {
    console.warn("[CROWS_UI] party sendMessage failed", err);
  }
}

export const PartyApiClient = {
  request(targetActorId?: number, targetCharacterId?: string): void {
    const actorId = toUnsignedFormId(targetActorId);
    const characterHint =
      typeof targetCharacterId === "string" && targetCharacterId.trim() && !targetCharacterId.startsWith("actor:")
        ? targetCharacterId.trim()
        : undefined;
    sendToClient(UiEventNames.PartyRequest, {
      ...(actorId > 0 ? { targetActorId: actorId } : {}),
      ...(characterHint ? { targetCharacterId: characterHint } : {}),
    });
  },
  accept(inviteId: string): void {
    sendToClient(UiEventNames.PartyAccept, { inviteId });
  },
  decline(inviteId: string): void {
    sendToClient(UiEventNames.PartyDecline, { inviteId });
  },
  leave(): void {
    sendToClient(UiEventNames.PartyLeave, {});
  },
  kick(targetCharacterId: string): void {
    sendToClient(UiEventNames.PartyKick, { targetCharacterId });
  },
  promote(targetCharacterId: string): void {
    sendToClient(UiEventNames.PartyPromote, { targetCharacterId });
  },
  disband(): void {
    sendToClient(UiEventNames.PartyDisband, {});
  },
  get(): void {
    sendToClient(UiEventNames.PartyGet, {});
  },
  close(): void {
    sendToClient(UiEventNames.PartyClose, { at: Date.now() });
  },
};
