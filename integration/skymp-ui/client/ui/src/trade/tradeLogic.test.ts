import { describe, expect, it } from "vitest";
import type { TradeInventoryItem, TradeSnapshot } from "../../../../shared/HudPayloads";
import {
  availableQuantity,
  canAddItem,
  clampQuantity,
  confirmPayload,
  filterInventoryByTab,
  GOLD_ITEM_ID,
  isEditingLocked,
  itemCategory,
  mapTradeError,
  shouldInvalidateConfirm,
  viewFromSnapshot,
} from "./tradeLogic";

function item(partial: Partial<TradeInventoryItem> & Pick<TradeInventoryItem, "itemId" | "displayName">): TradeInventoryItem {
  return {
    baseId: 1,
    quantity: 1,
    reservedQuantity: 0,
    availableQuantity: 1,
    tradable: true,
    stackable: true,
    ...partial,
  };
}

function snap(partial: Partial<TradeSnapshot>): TradeSnapshot {
  return {
    sessionId: "s1",
    state: "NEGOTIATING",
    revision: 1,
    characterAId: "a",
    characterBId: "b",
    me: { characterId: "a", name: "Lucas" },
    otherPlayer: { characterId: "b", name: "Player B" },
    myOffer: [],
    theirOffer: [],
    myConfirmed: false,
    theirConfirmed: false,
    myInventory: [],
    goldItemId: GOLD_ITEM_ID,
    ...partial,
  };
}

describe("tradeLogic", () => {
  it("renders offer/inventory/revision fields from snapshot", () => {
    const s = snap({
      revision: 3,
      myOffer: [{ itemId: "Skyrim.esm:000139B9", quantity: 1, displayName: "Iron Sword" }],
      theirOffer: [{ itemId: GOLD_ITEM_ID, quantity: 500, displayName: "Gold", isGold: true }],
      myInventory: [item({ itemId: "Skyrim.esm:000139B9", displayName: "Iron Sword", quantity: 1, reservedQuantity: 1, availableQuantity: 0 })],
    });
    expect(s.myOffer[0].displayName).toBe("Iron Sword");
    expect(s.theirOffer[0].quantity).toBe(500);
    expect(s.revision).toBe(3);
    expect(s.myInventory?.[0].availableQuantity).toBe(0);
  });

  it("reserved item with available=0 cannot be added", () => {
    const sword = item({
      itemId: "Skyrim.esm:000139B9",
      displayName: "Iron Sword",
      quantity: 1,
      reservedQuantity: 1,
      availableQuantity: 0,
    });
    expect(availableQuantity(sword)).toBe(0);
    expect(canAddItem(sword, 1)).toBe(false);
  });

  it("quantity selector cannot exceed available gold", () => {
    expect(clampQuantity(501, 1, 500)).toBe(500);
    expect(clampQuantity(0, 1, 500)).toBe(1);
    expect(clampQuantity(50, 1, 500)).toBe(50);
  });

  it("confirm payload uses visible revision", () => {
    expect(confirmPayload(5)).toEqual({ revision: 5 });
  });

  it("maps known backend errors", () => {
    expect(mapTradeError("ITEM_NOT_TRADEABLE")).toMatch(/não pode ser negociado/i);
    expect(mapTradeError("INSUFFICIENT_AVAILABLE_QUANTITY")).toMatch(/disponível/i);
    expect(mapTradeError("STALE_TRADE_REVISION")).toMatch(/oferta mudou/i);
    expect(mapTradeError("TRADE_EXPIRED")).toMatch(/expirou/i);
    expect(mapTradeError("TRADE_ALREADY_ACTIVE")).toMatch(/já está/i);
    expect(mapTradeError("TRADE_NOT_PARTICIPANT")).toMatch(/não pertence/i);
    expect(mapTradeError("TRADE_TARGET_NOT_PLAYER")).toMatch(/pressione E/i);
    expect(mapTradeError("TRADE_TARGET_NOT_PLAYER")).not.toMatch(/pressione T/i);
  });

  it("invalidates confirmation when revision advances", () => {
    const prev = snap({ revision: 5, myConfirmed: true });
    const next = snap({ revision: 6, myConfirmed: false });
    expect(shouldInvalidateConfirm(prev, next)).toBe(true);
  });

  it("locks controls while settling", () => {
    expect(isEditingLocked("SETTLING")).toBe(true);
    expect(isEditingLocked("NEGOTIATING")).toBe(false);
  });

  it("maps invite vs waiting from pending snapshot", () => {
    expect(viewFromSnapshot(snap({ state: "PENDING", me: { characterId: "b", name: "B" }, characterBId: "b" }))).toBe("invite");
    expect(viewFromSnapshot(snap({ state: "PENDING", me: { characterId: "a", name: "A" }, characterBId: "b" }))).toBe("waiting");
    expect(viewFromSnapshot(snap({ state: "COMPLETED" }))).toBe("completed");
    expect(viewFromSnapshot(snap({ state: "CANCELLED" }))).toBe("cancelled");
  });

  it("classifies inventory tabs without requiring a card grid", () => {
    expect(itemCategory({ itemId: "x", displayName: "Iron Sword" })).toBe("weapons");
    expect(itemCategory({ itemId: "x", displayName: "Iron Armor" })).toBe("armor");
    expect(itemCategory({ itemId: "x", displayName: "Potion of Healing" })).toBe("potions");
    const items = [
      item({ itemId: "1", displayName: "Iron Sword" }),
      item({ itemId: "2", displayName: "Potion of Healing" }),
    ];
    expect(filterInventoryByTab(items, "weapons")).toHaveLength(1);
    expect(filterInventoryByTab(items, "all")).toHaveLength(2);
  });
});
