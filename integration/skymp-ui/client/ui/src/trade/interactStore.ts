import { create } from "zustand";
import { toUnsignedFormId } from "../../../../shared/formIds";
import type { PlayerInteractPayload } from "../../../../shared/HudPayloads";
import { PartyApiClient } from "../party/partyApi";
import { TradeApiClient } from "./tradeApi";

type InteractStore = {
  target: PlayerInteractPayload | null;
  open: (payload: unknown) => boolean;
  close: () => void;
  startTrade: () => boolean;
  startParty: () => boolean;
};

function asTarget(raw: unknown): PlayerInteractPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const targetActorId = toUnsignedFormId(o.targetActorId);
  const name = typeof o.name === "string" && o.name.trim() ? o.name.trim() : "Jogador";
  if (targetActorId <= 0) return null;
  const targetCharacterId =
    typeof o.targetCharacterId === "string" && o.targetCharacterId.trim()
      ? o.targetCharacterId.trim()
      : `actor:${targetActorId}`;
  return { targetActorId, targetCharacterId, name };
}

export const useInteractStore = create<InteractStore>((set, get) => ({
  target: null,
  open: (payload) => {
    const next = asTarget(payload);
    if (!next) return false;
    set({ target: next });
    return true;
  },
  close: () => set({ target: null }),
  startTrade: () => {
    const target = get().target;
    if (!target) return false;
    set({ target: null });
    TradeApiClient.request(target.targetActorId, undefined, target.targetCharacterId);
    return true;
  },
  startParty: () => {
    const target = get().target;
    if (!target) return false;
    set({ target: null });
    PartyApiClient.request(target.targetActorId, target.targetCharacterId);
    return true;
  },
}));
