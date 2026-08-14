import { create } from "zustand";
import type { TradeErrorPayload, TradeInventoryItem, TradeSnapshot } from "../../../../shared/HudPayloads";
import { TradeApiClient } from "./tradeApi";
import {
  canAddItem,
  clampQuantity,
  mapTradeError,
  shouldInvalidateConfirm,
  viewFromSnapshot,
  type TradeView,
} from "./tradeLogic";

export type TradeModal = "none" | "quantity" | "confirmReview" | "cancelConfirm";

type TradeStore = {
  session: TradeSnapshot | null;
  view: TradeView;
  isLoading: boolean;
  pendingAction: string | null;
  error: string | null;
  banner: string | null;
  selectedItem: TradeInventoryItem | null;
  selectedQuantity: number;
  modal: TradeModal;
  applySnapshot: (payload: unknown) => boolean;
  applyError: (payload: unknown) => boolean;
  close: () => void;
  selectItem: (item: TradeInventoryItem | null) => void;
  setQuantity: (qty: number) => void;
  openQuantity: (item: TradeInventoryItem) => void;
  openConfirmReview: () => void;
  openCancelConfirm: () => void;
  closeModal: () => void;
  accept: () => boolean;
  decline: () => boolean;
  addSelected: () => boolean;
  removeFromOffer: (itemId: string, quantity?: number | null) => boolean;
  confirmVisible: () => boolean;
  cancelSession: () => boolean;
  refresh: () => void;
};

function asSnapshot(raw: unknown): TradeSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.sessionId !== "string" || typeof o.state !== "string") return null;
  const revision = Number(o.revision);
  if (!Number.isFinite(revision) || !Number.isInteger(revision)) return null;
  return raw as TradeSnapshot;
}

export const useTradeStore = create<TradeStore>((set, get) => ({
  session: null,
  view: "closed",
  isLoading: false,
  pendingAction: null,
  error: null,
  banner: null,
  selectedItem: null,
  selectedQuantity: 1,
  modal: "none",

  applySnapshot: (payload) => {
    const next = asSnapshot(payload);
    if (!next) return false;
    const prev = get().session;
    // Evita "Troca concluída" duplicada quando ambos os confirms fazem pushBoth.
    if (
      prev &&
      next.sessionId === prev.sessionId &&
      prev.state === "COMPLETED" &&
      next.state === "COMPLETED"
    ) {
      return true;
    }
    const offerChanged = shouldInvalidateConfirm(prev, next);
    const stale = Boolean(next.staleRevision) || offerChanged;
    const remoteTouch = Boolean(prev && prev.revision < next.revision && !stale);
    let banner: string | null = null;
    if (next.state === "SETTLING") banner = "Finalizando troca...";
    else if (stale && next.staleRevision) banner = "A oferta foi atualizada. Revise antes de confirmar.";
    else if (offerChanged) banner = "A oferta foi alterada. Confirme novamente.";
    else if (remoteTouch) banner = "Oferta atualizada";
    set({
      session: next,
      view: viewFromSnapshot(next),
      isLoading: false,
      pendingAction: null,
      error: stale ? mapTradeError("STALE_TRADE_REVISION") : null,
      banner,
      modal: next.state === "SETTLING" || viewFromSnapshot(next) !== "negotiating" ? "none" : get().modal,
    });
    return true;
  },

  applyError: (payload) => {
    const code = payload && typeof payload === "object" && "code" in payload
      ? String((payload as TradeErrorPayload).code)
      : "";
    const session = get().session;
    set({
      isLoading: false,
      pendingAction: null,
      error: mapTradeError(code),
    });
    if (code === "STALE_TRADE_REVISION" && session?.sessionId) {
      TradeApiClient.get(session.sessionId);
    }
    return true;
  },

  close: () => {
    const prev = get().session;
    set({
      session: null,
      view: "closed",
      isLoading: false,
      pendingAction: null,
      error: null,
      banner: null,
      selectedItem: null,
      selectedQuantity: 1,
      modal: "none",
    });
    if (prev) TradeApiClient.uiClosed();
  },

  selectItem: (item) => set({ selectedItem: item }),

  setQuantity: (qty) => {
    const item = get().selectedItem;
    const max = item ? Math.max(1, item.availableQuantity) : 1;
    set({ selectedQuantity: clampQuantity(qty, 1, max) });
  },

  openQuantity: (item) => {
    if (!canAddItem(item, 1) || get().pendingAction) return;
    if (!item.stackable || item.availableQuantity <= 1) {
      set({ selectedItem: item, selectedQuantity: 1 });
      get().addSelected();
      return;
    }
    set({ selectedItem: item, selectedQuantity: 1, modal: "quantity" });
  },

  openConfirmReview: () => {
    if (get().pendingAction || !get().session) return;
    set({ modal: "confirmReview" });
  },

  openCancelConfirm: () => {
    if (!get().session) return;
    set({ modal: "cancelConfirm" });
  },

  closeModal: () => set({ modal: "none" }),

  accept: () => {
    const session = get().session;
    if (!session || get().pendingAction) return false;
    set({ pendingAction: "accept", isLoading: true, error: null });
    TradeApiClient.accept(session.sessionId);
    return true;
  },

  decline: () => {
    const session = get().session;
    if (!session || get().pendingAction) return false;
    set({ pendingAction: "decline", isLoading: true, error: null });
    TradeApiClient.decline(session.sessionId);
    return true;
  },

  addSelected: () => {
    const { session, selectedItem, selectedQuantity, pendingAction } = get();
    if (!session || !selectedItem || pendingAction) return false;
    if (!canAddItem(selectedItem, selectedQuantity)) return false;
    set({ pendingAction: "add", isLoading: true, error: null, modal: "none" });
    TradeApiClient.addItem(session.sessionId, selectedItem.itemId, selectedQuantity, session.revision);
    return true;
  },

  removeFromOffer: (itemId, quantity = null) => {
    const { session, pendingAction } = get();
    if (!session || pendingAction) return false;
    set({ pendingAction: "remove", isLoading: true, error: null });
    TradeApiClient.removeItem(session.sessionId, itemId, quantity, session.revision);
    return true;
  },

  confirmVisible: () => {
    const { session, pendingAction } = get();
    if (!session || pendingAction || session.myConfirmed) return false;
    set({ pendingAction: "confirm", isLoading: true, error: null, modal: "none" });
    TradeApiClient.confirm(session.sessionId, session.revision);
    return true;
  },

  cancelSession: () => {
    const { session, pendingAction } = get();
    if (!session || pendingAction) return false;
    set({ pendingAction: "cancel", isLoading: true, error: null, modal: "none" });
    TradeApiClient.cancel(session.sessionId);
    return true;
  },

  refresh: () => {
    const session = get().session;
    if (!session) return;
    TradeApiClient.get(session.sessionId);
  },
}));
