import { describe, expect, it } from "vitest";
import { useHudStore } from "./hudStore";

describe("hudStore", () => {
  it("applies hud:init and partial economy", () => {
    useHudStore.getState().resetOnDisconnect();
    useHudStore.getState().setVisible(true);
    const ok = useHudStore.getState().applyInit({
      characterId: "c1",
      characterName: "Lucas Magno",
      level: 12,
      profession: null,
      faction: null,
      gold: 0,
      health: 95,
      maxHealth: 100,
      hunger: 82,
      latencyMs: null,
      connectionStatus: "online",
    });
    expect(ok).toBe(true);
    expect(useHudStore.getState().characterName).toBe("Lucas Magno");
    expect(useHudStore.getState().profession).toBeNull();

    expect(useHudStore.getState().applyEconomy({ gold: -1 })).toBe(false);
    expect(useHudStore.getState().gold).toBe(0);

    expect(useHudStore.getState().applyEconomy({ gold: 1350 })).toBe(true);
    expect(useHudStore.getState().gold).toBe(1350);
    expect(useHudStore.getState().characterName).toBe("Lucas Magno");
  });

  it("hides hunger feature via flags without clearing state", () => {
    useHudStore.getState().setFeatures({ hunger: false });
    expect(useHudStore.getState().features.hunger).toBe(false);
  });
});
