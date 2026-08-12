import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DungeonContainerBaselineRegistry } from "../src/DungeonContainerBaselineRegistry";
import { cloneInventory } from "../src/inventoryClone";
import type { SkyMpDungeonApi } from "../src/types";

describe("container baseline", () => {
  it("cloneInventory preserves metadata", () => {
    const raw = {
      entries: [
        {
          baseId: 1,
          count: 2,
          worn: true,
          enchantmentId: 99,
          name: "Sword",
          extra: { x: 1 },
        },
      ],
    };
    const cloned = cloneInventory(raw);
    assert.equal(cloned.entries[0].worn, true);
    assert.equal(cloned.entries[0].enchantmentId, 99);
    (raw.entries[0] as { count: number }).count = 99;
    assert.equal(cloned.entries[0].count, 2);
  });

  it("capture once; loot does not mutate baseline; restore works", () => {
    const inventories: Record<
      number,
      { entries: Array<Record<string, unknown>> }
    > = {
      100: {
        entries: [
          { baseId: 0xf, count: 5, name: "Gold" },
          { baseId: 0x12, count: 1, health: 0.8 },
        ],
      },
    };
    const mp: SkyMpDungeonApi = {
      get(formId, prop) {
        if (prop === "inventory") return inventories[formId];
        return undefined;
      },
      set(formId, prop, value) {
        if (prop === "inventory") {
          inventories[formId] = value as typeof inventories[number];
        }
      },
    };

    const base = new DungeonContainerBaselineRegistry();
    base.captureIfNeeded(mp, "d1", 100, "stash");
    inventories[100] = { entries: [{ baseId: 0xf, count: 1 }] };
    // second capture must not overwrite
    base.captureIfNeeded(mp, "d1", 100, "stash");
    base.restore(mp, 100);
    assert.equal(inventories[100].entries.length, 2);
    assert.equal(inventories[100].entries[1].health, 0.8);
  });

  it("deposited player items disappear on restore", () => {
    const inventories: Record<
      number,
      { entries: Array<Record<string, unknown>> }
    > = {
      1: { entries: [{ baseId: 1, count: 3 }] },
    };
    const mp: SkyMpDungeonApi = {
      get(formId, prop) {
        return prop === "inventory" ? inventories[formId] : undefined;
      },
      set(formId, prop, value) {
        if (prop === "inventory") {
          inventories[formId] = value as typeof inventories[number];
        }
      },
    };
    const base = new DungeonContainerBaselineRegistry();
    base.captureIfNeeded(mp, "d1", 1, "cell");
    inventories[1] = {
      entries: [
        { baseId: 1, count: 3 },
        { baseId: 99, count: 1, name: "PlayerJunk" },
      ],
    };
    base.restore(mp, 1);
    assert.equal(inventories[1].entries.length, 1);
    assert.equal(inventories[1].entries[0].baseId, 1);
  });
});
