import { afterEach, describe, expect, it, vi } from "vitest";
import { GOLD_ITEM_ID } from "../../../../shared/HudPayloads";
import { useTradeStore } from "./tradeStore";

function resetStore(): void {
  useTradeStore.setState({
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
}

describe("tradeStore", () => {
  afterEach(() => {
    resetStore();
    vi.unstubAllGlobals();
  });

  it("stale revision refreshes snapshot via trade:get", () => {
    const send = vi.fn();
    vi.stubGlobal("skyrimPlatform", { sendMessage: send });
    useTradeStore.getState().applySnapshot({
      sessionId: "s1",
      state: "NEGOTIATING",
      revision: 5,
      characterAId: "a",
      characterBId: "b",
      me: { characterId: "a", name: "A" },
      otherPlayer: { characterId: "b", name: "B" },
      myOffer: [],
      theirOffer: [],
      myConfirmed: true,
      theirConfirmed: false,
      myInventory: [],
    });
    useTradeStore.getState().applyError({ code: "STALE_TRADE_REVISION", sessionId: "s1" });
    expect(send).toHaveBeenCalledWith("crows-ui", "trade:get", { sessionId: "s1" });
  });

  it("offer change removes confirmed visual state", () => {
    useTradeStore.getState().applySnapshot({
      sessionId: "s1",
      state: "NEGOTIATING",
      revision: 5,
      characterAId: "a",
      characterBId: "b",
      me: { characterId: "a", name: "A" },
      otherPlayer: { characterId: "b", name: "B" },
      myOffer: [],
      theirOffer: [{ itemId: GOLD_ITEM_ID, quantity: 500, isGold: true }],
      myConfirmed: true,
      theirConfirmed: false,
      myInventory: [],
    });
    useTradeStore.getState().applySnapshot({
      sessionId: "s1",
      state: "NEGOTIATING",
      revision: 6,
      characterAId: "a",
      characterBId: "b",
      me: { characterId: "a", name: "A" },
      otherPlayer: { characterId: "b", name: "B" },
      myOffer: [],
      theirOffer: [{ itemId: GOLD_ITEM_ID, quantity: 100, isGold: true }],
      myConfirmed: false,
      theirConfirmed: false,
      myInventory: [],
    });
    const s = useTradeStore.getState();
    expect(s.session?.myConfirmed).toBe(false);
    expect(s.banner).toMatch(/alterada/i);
  });

  it("settling snapshot keeps session and clears pending action", () => {
    useTradeStore.getState().applySnapshot({
      sessionId: "s1",
      state: "SETTLING",
      revision: 3,
      characterAId: "a",
      characterBId: "b",
      me: { characterId: "a", name: "A" },
      otherPlayer: { characterId: "b", name: "B" },
      myOffer: [],
      theirOffer: [],
      myConfirmed: true,
      theirConfirmed: true,
      myInventory: [],
    });
    expect(useTradeStore.getState().view).toBe("settling");
    expect(useTradeStore.getState().pendingAction).toBeNull();
    expect(useTradeStore.getState().banner).toMatch(/Finalizando/i);
  });

  it("completed and cancelled views are terminal", () => {
    useTradeStore.getState().applySnapshot({
      sessionId: "s1",
      state: "COMPLETED",
      revision: 3,
      characterAId: "a",
      characterBId: "b",
      myOffer: [],
      theirOffer: [],
      myConfirmed: true,
      theirConfirmed: true,
    });
    expect(useTradeStore.getState().view).toBe("completed");
    useTradeStore.getState().applySnapshot({
      sessionId: "s1",
      state: "CANCELLED",
      revision: 3,
      characterAId: "a",
      characterBId: "b",
      cancelReason: "DECLINED",
      myOffer: [],
      theirOffer: [],
      myConfirmed: false,
      theirConfirmed: false,
    });
    expect(useTradeStore.getState().view).toBe("cancelled");
  });

  it("invite accept/decline call backend events", () => {
    const send = vi.fn();
    vi.stubGlobal("skyrimPlatform", { sendMessage: send });
    useTradeStore.getState().applySnapshot({
      sessionId: "s1",
      state: "PENDING",
      revision: 1,
      characterAId: "a",
      characterBId: "b",
      me: { characterId: "b", name: "B" },
      otherPlayer: { characterId: "a", name: "Lucas" },
      myOffer: [],
      theirOffer: [],
      myConfirmed: false,
      theirConfirmed: false,
    });
    expect(useTradeStore.getState().view).toBe("invite");
    expect(useTradeStore.getState().accept()).toBe(true);
    expect(send).toHaveBeenCalledWith("crows-ui", "trade:accept", { sessionId: "s1" });
    resetStore();
    send.mockClear();
    useTradeStore.getState().applySnapshot({
      sessionId: "s1",
      state: "PENDING",
      revision: 1,
      characterAId: "a",
      characterBId: "b",
      me: { characterId: "b", name: "B" },
      otherPlayer: { characterId: "a", name: "Lucas" },
      myOffer: [],
      theirOffer: [],
      myConfirmed: false,
      theirConfirmed: false,
    });
    expect(useTradeStore.getState().decline()).toBe(true);
    expect(send).toHaveBeenCalledWith("crows-ui", "trade:decline", { sessionId: "s1" });
  });

  it("double click does not send a second mutation", () => {
    const send = vi.fn();
    vi.stubGlobal("skyrimPlatform", { sendMessage: send });
    useTradeStore.getState().applySnapshot({
      sessionId: "s1",
      state: "NEGOTIATING",
      revision: 5,
      characterAId: "a",
      characterBId: "b",
      me: { characterId: "a", name: "A" },
      otherPlayer: { characterId: "b", name: "B" },
      myOffer: [],
      theirOffer: [],
      myConfirmed: false,
      theirConfirmed: false,
      myInventory: [
        {
          itemId: GOLD_ITEM_ID,
          baseId: 15,
          displayName: "Gold",
          quantity: 500,
          reservedQuantity: 0,
          availableQuantity: 500,
          tradable: true,
          stackable: true,
          isGold: true,
        },
      ],
    });
    useTradeStore.getState().selectItem(useTradeStore.getState().session!.myInventory![0]);
    useTradeStore.getState().setQuantity(50);
    expect(useTradeStore.getState().addSelected()).toBe(true);
    expect(useTradeStore.getState().addSelected()).toBe(false);
    expect(send.mock.calls.filter((c) => c[1] === "trade:add")).toHaveLength(1);
    expect(send).toHaveBeenCalledWith("crows-ui", "trade:add", {
      sessionId: "s1",
      itemId: GOLD_ITEM_ID,
      quantity: 50,
      revision: 5,
    });
  });

  it("confirm sends the visible revision", () => {
    const send = vi.fn();
    vi.stubGlobal("skyrimPlatform", { sendMessage: send });
    useTradeStore.getState().applySnapshot({
      sessionId: "s1",
      state: "NEGOTIATING",
      revision: 5,
      characterAId: "a",
      characterBId: "b",
      me: { characterId: "a", name: "A" },
      otherPlayer: { characterId: "b", name: "B" },
      myOffer: [],
      theirOffer: [],
      myConfirmed: false,
      theirConfirmed: false,
    });
    expect(useTradeStore.getState().confirmVisible()).toBe(true);
    expect(send).toHaveBeenCalledWith("crows-ui", "trade:confirm", { sessionId: "s1", revision: 5 });
  });
});
