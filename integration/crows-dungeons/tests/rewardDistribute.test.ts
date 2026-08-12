import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SeededRandom } from "../src/rng";
import { distributeRewards } from "../src/rewards/RewardDistributor";
import type { GeneratedLootItem } from "../src/rewards/types";

function makeItems(n: number): GeneratedLootItem[] {
  const out: GeneratedLootItem[] = [];
  for (let i = 0; i < n; i++) {
    out.push({
      itemId: `i${i}`,
      baseFormDesc: `${(0x1000 + i).toString(16)}:Skyrim.esm`,
      baseId: 0x1000 + i,
      rarity: "COMMON",
      category: "MISC",
      count: 1,
    });
  }
  return out;
}

function totalCount(entries: Array<{ baseId: number; count: number }>): number {
  return entries.reduce((s, e) => s + e.count, 0);
}

describe("reward distribution", () => {
  it("21. 1 container receives all items + gold", () => {
    const r = distributeRewards({
      containerIds: [1],
      itemRolls: makeItems(5),
      gold: 40,
      goldBaseId: 0xf,
      random: new SeededRandom(1),
    });
    assert.equal(r.length, 1);
    assert.equal(r[0]!.entries.filter((e) => e.baseId !== 0xf).length, 5);
    const gold = r[0]!.entries.find((e) => e.baseId === 0xf);
    assert.equal(gold?.count, 40);
  });

  it("22. 2 containers — no item loss", () => {
    const items = makeItems(6);
    const r = distributeRewards({
      containerIds: [1, 2],
      itemRolls: items,
      gold: 10,
      goldBaseId: 0xf,
      random: new SeededRandom(2),
    });
    assert.equal(r.length, 2);
    const itemEntries = r.flatMap((c) =>
      c.entries.filter((e) => e.baseId !== 0xf),
    );
    assert.equal(totalCount(itemEntries), 6);
    const gold = r.flatMap((c) => c.entries.filter((e) => e.baseId === 0xf));
    assert.equal(totalCount(gold), 10);
  });

  it("23. 10 containers", () => {
    const r = distributeRewards({
      containerIds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      itemRolls: makeItems(10),
      gold: 100,
      goldBaseId: 0xf,
      random: new SeededRandom(3),
    });
    assert.equal(r.length, 10);
    assert.equal(
      totalCount(r.flatMap((c) => c.entries.filter((e) => e.baseId !== 0xf))),
      10,
    );
    assert.equal(
      totalCount(r.flatMap((c) => c.entries.filter((e) => e.baseId === 0xf))),
      100,
    );
  });

  it("24. more containers than items", () => {
    const r = distributeRewards({
      containerIds: [1, 2, 3, 4, 5],
      itemRolls: makeItems(2),
      gold: 0,
      goldBaseId: 0xf,
      random: new SeededRandom(4),
    });
    const withItems = r.filter((c) => c.entries.length > 0);
    assert.ok(withItems.length <= 2);
    assert.equal(totalCount(r.flatMap((c) => c.entries)), 2);
  });

  it("25. items distributed deterministically", () => {
    const a = distributeRewards({
      containerIds: [10, 20, 30],
      itemRolls: makeItems(9),
      gold: 15,
      goldBaseId: 0xf,
      random: new SeededRandom(99),
    });
    const b = distributeRewards({
      containerIds: [10, 20, 30],
      itemRolls: makeItems(9),
      gold: 15,
      goldBaseId: 0xf,
      random: new SeededRandom(99),
    });
    assert.deepEqual(a, b);
  });

  it("26. no item lost", () => {
    const items = makeItems(17);
    items[0]!.count = 3;
    const r = distributeRewards({
      containerIds: [1, 2, 3],
      itemRolls: items,
      gold: 0,
      goldBaseId: 0xf,
      random: new SeededRandom(5),
    });
    assert.equal(totalCount(r.flatMap((c) => c.entries)), 3 + 16);
  });

  it("27. gold total preserved", () => {
    for (const gold of [1, 7, 50, 250]) {
      const r = distributeRewards({
        containerIds: [1, 2, 3, 4],
        itemRolls: [],
        gold,
        goldBaseId: 0xf,
        random: new SeededRandom(gold + 10),
      });
      assert.equal(
        totalCount(r.flatMap((c) => c.entries.filter((e) => e.baseId === 0xf))),
        gold,
      );
    }
  });
});
