import { create } from "zustand";
import type { PartyInviteView, PartySnapshot } from "../../../../shared/HudPayloads";
import { PartyApiClient } from "./partyApi";

export type PartyView = "closed" | "invite" | "panel";

type PartyStore = {
  snapshot: PartySnapshot | null;
  view: PartyView;
  open: boolean;
  error: string | null;
  selectedCharacterId: string | null;
  applySnapshot: (payload: unknown) => boolean;
  applyError: (payload: unknown) => boolean;
  toggleOpen: () => void;
  dismiss: () => void;
  close: () => void;
  selectMember: (characterId: string | null) => void;
  accept: () => boolean;
  decline: () => boolean;
  leave: () => boolean;
  kick: () => boolean;
  promote: () => boolean;
  disband: () => boolean;
};

function asString(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (value == null) return "";
  return String(value).trim();
}

function asInvite(raw: unknown): PartyInviteView | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const inviteId = asString(o.inviteId);
  const invitedCharacterId = asString(o.invitedCharacterId);
  if (!inviteId || !invitedCharacterId) return null;
  const inviterName = asString(o.inviterName) || "Jogador";
  return {
    inviteId,
    inviterCharacterId: asString(o.inviterCharacterId),
    inviterName,
    invitedCharacterId,
    expiresAt: asString(o.expiresAt),
    status: asString(o.status) || "PENDING",
  };
}

function asSnapshot(raw: unknown): PartySnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const viewerCharacterId = asString(o.viewerCharacterId);
  if (!viewerCharacterId) return null;
  const members = Array.isArray(o.members) ? o.members : [];
  return {
    partyId: asString(o.partyId) || null,
    leaderCharacterId: asString(o.leaderCharacterId) || null,
    status: asString(o.status) || null,
    members: members.filter((m) => m && typeof m === "object" && typeof (m as { characterId?: unknown }).characterId === "string") as PartySnapshot["members"],
    pendingInvite: asInvite(o.pendingInvite),
    viewerCharacterId,
  };
}

export const usePartyStore = create<PartyStore>((set, get) => ({
  snapshot: null,
  view: "closed",
  open: false,
  error: null,
  selectedCharacterId: null,

  applySnapshot: (payload) => {
    const next = asSnapshot(payload);
    if (!next) return false;
    const pending = next.pendingInvite;
    const isInvitee = Boolean(
      pending && String(pending.invitedCharacterId).toLowerCase() === String(next.viewerCharacterId).toLowerCase(),
    );
    if (isInvitee) {
      set({ snapshot: next, view: "invite", open: true, error: null, selectedCharacterId: null });
      return true;
    }
    if (next.partyId && next.members.length > 0) {
      const prev = get().snapshot;
      const justFormed = !prev?.partyId;
      const wasInvite = get().view === "invite";
      const keepOpen = get().open || justFormed || wasInvite;
      set({
        snapshot: next,
        view: keepOpen ? "panel" : get().view,
        open: keepOpen,
        error: null,
      });
      return true;
    }
    if (get().open) {
      set({ snapshot: next, view: "panel", error: null, selectedCharacterId: null });
    } else {
      set({ snapshot: next, view: "closed", open: false, error: null, selectedCharacterId: null });
    }
    return true;
  },

  applyError: (payload) => {
    if (!payload || typeof payload !== "object") return false;
    const code = String((payload as { code?: unknown }).code || "");
    if (!code) return false;
    set({ error: code });
    return true;
  },

  toggleOpen: () => {
    const next = !get().open;
    set({ open: next, view: next ? "panel" : "closed" });
    if (next) PartyApiClient.get();
  },

  dismiss: () => {
    set({ open: false, view: "closed", selectedCharacterId: null });
  },

  close: () => {
    get().dismiss();
    PartyApiClient.close();
  },

  selectMember: (characterId) => set({ selectedCharacterId: characterId }),

  accept: () => {
    const invite = get().snapshot?.pendingInvite;
    if (!invite) return false;
    PartyApiClient.accept(invite.inviteId);
    return true;
  },

  decline: () => {
    const invite = get().snapshot?.pendingInvite;
    if (!invite) return false;
    PartyApiClient.decline(invite.inviteId);
    return true;
  },

  leave: () => {
    PartyApiClient.leave();
    return true;
  },

  kick: () => {
    const id = get().selectedCharacterId;
    if (!id) return false;
    PartyApiClient.kick(id);
    return true;
  },

  promote: () => {
    const id = get().selectedCharacterId;
    if (!id) return false;
    PartyApiClient.promote(id);
    return true;
  },

  disband: () => {
    PartyApiClient.disband();
    return true;
  },
}));
