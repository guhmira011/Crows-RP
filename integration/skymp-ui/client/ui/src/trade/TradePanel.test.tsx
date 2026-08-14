import { describe, expect, it } from "vitest";
import React from "react";
import { createRoot } from "react-dom/client";
import { GOLD_ITEM_ID } from "../../../../shared/HudPayloads";
import { TradePanel } from "../components/TradePanel";
import { useTradeStore } from "./tradeStore";

describe("TradePanel", () => {
  it("renders my offer, their offer and inventory", async () => {
    useTradeStore.setState({
      session: {
        sessionId: "s1",
        state: "NEGOTIATING",
        revision: 2,
        characterAId: "a",
        characterBId: "b",
        me: { characterId: "a", name: "Lucas" },
        otherPlayer: { characterId: "b", name: "Player B" },
        myOffer: [{ itemId: "Skyrim.esm:000139B9", quantity: 1, displayName: "Iron Sword" }],
        theirOffer: [{ itemId: GOLD_ITEM_ID, quantity: 500, displayName: "Gold", isGold: true }],
        myConfirmed: false,
        theirConfirmed: false,
        myInventory: [
          {
            itemId: "Skyrim.esm:000139B9",
            baseId: 80313,
            displayName: "Iron Sword",
            quantity: 1,
            reservedQuantity: 1,
            availableQuantity: 0,
            tradable: true,
            stackable: false,
          },
        ],
      },
      view: "negotiating",
      isLoading: false,
      pendingAction: null,
      error: null,
      banner: null,
      selectedItem: null,
      selectedQuantity: 1,
      modal: "none",
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    root.render(React.createElement(TradePanel));
    await new Promise((r) => setTimeout(r, 30));
    expect(host.textContent).toMatch(/Iron Sword/);
    expect(host.textContent).toMatch(/500/);
    expect(host.textContent).toMatch(/Player B/);
    expect(host.textContent).toMatch(/reservado/i);
    expect(host.textContent).toMatch(/Troca/i);
    expect(host.textContent).toMatch(/Inventário/i);
    root.unmount();
    host.remove();
  });

  it("shows invite confirmation for the other player", async () => {
    useTradeStore.setState({
      session: {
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
        myInventory: [],
      },
      view: "invite",
      isLoading: false,
      pendingAction: null,
      error: null,
      banner: null,
      selectedItem: null,
      selectedQuantity: 1,
      modal: "none",
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    root.render(React.createElement(TradePanel));
    await new Promise((r) => setTimeout(r, 30));
    expect(host.textContent).toMatch(/Lucas quer negociar/);
    expect(host.textContent).toMatch(/Aceitar/);
    expect(host.textContent).toMatch(/Recusar/);
    root.unmount();
    host.remove();
  });
});
