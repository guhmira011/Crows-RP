import assert from "node:assert/strict";
import * as path from "node:path";
import { describe, it } from "node:test";
import { SeededRandom } from "../src/rng";
import { DungeonRewardService } from "../src/rewards/index";
import { generateDungeonLoot } from "../src/rewards/LootGenerator";
import {
  defaultRewardsDir,
  loadRewardConfigBundle,
} from "../src/rewards/rewardConfigLoader";
import type { DifficultyName, LootRarity } from "../src/rewards/types";

const PKG_ROOT = path.join(__dirname, "..", "..");
const bundle = loadRewardConfigBundle(defaultRewardsDir(PKG_ROOT));
const service = new DungeonRewardService(bundle);
const preset = bundle.presets.get("dungeon_general")!;

function gen(difficulty: DifficultyName, seed: number, rolls = 200) {
  const cfg = bundle.difficulties[difficulty];
  const seen: Record<LootRarity, number> = {
    COMMON: 0,
    UNCOMMON: 0,
    RARE: 0,
    EPIC: 0,
    LEGENDARY: 0,
    RELIC: 0,
  };
  for (let i = 0; i < rolls; i++) {
    const r = generateDungeonLoot({
      difficultyConfig: cfg,
      catalog: bundle.catalog,
      lootPreset: preset,
      random: new SeededRandom((seed + i * 17) >>> 0),
    });
    for (const k of Object.keys(seen) as LootRarity[]) {
      seen[k] += r.rarities[k];
    }
  }
  return seen;
}

describe("loot generator", () => {
  it("9. VERY_EASY never generates EPIC/LEGENDARY/RELIC", () => {
    const seen = gen("VERY_EASY", 11, 500);
    assert.equal(seen.EPIC, 0);
    assert.equal(seen.LEGENDARY, 0);
    assert.equal(seen.RELIC, 0);
  });

  it("10. MEDIUM can generate LEGENDARY (weight > 0)", () => {
    // Force many runs with seeds that explore the space
    let got = false;
    for (let i = 0; i < 5000 && !got; i++) {
      const r = generateDungeonLoot({
        difficultyConfig: bundle.difficulties.MEDIUM,
        catalog: bundle.catalog,
        lootPreset: preset,
        random: new SeededRandom((1000 + i) >>> 0),
      });
      if (r.rarities.LEGENDARY > 0) got = true;
    }
    assert.equal(got, true);
  });

  it("11. MEDIUM never generates RELIC with current config", () => {
    const seen = gen("MEDIUM", 42, 800);
    assert.equal(seen.RELIC, 0);
  });

  it("12. HARD respects RELIC cap (=1)", () => {
    for (let i = 0; i < 300; i++) {
      const r = generateDungeonLoot({
        difficultyConfig: bundle.difficulties.HARD,
        catalog: bundle.catalog,
        lootPreset: preset,
        random: new SeededRandom((2000 + i) >>> 0),
      });
      assert.ok(r.rarities.RELIC <= 1);
    }
  });

  it("13. VERY_HARD respects LEGENDARY cap (=2)", () => {
    for (let i = 0; i < 300; i++) {
      const r = generateDungeonLoot({
        difficultyConfig: bundle.difficulties.VERY_HARD,
        catalog: bundle.catalog,
        lootPreset: preset,
        random: new SeededRandom((3000 + i) >>> 0),
      });
      assert.ok(r.rarities.LEGENDARY <= 2);
      assert.ok(r.rarities.RELIC <= 1);
    }
  });

  it("14. downgrade when cap reached", () => {
    const cfg = {
      ...bundle.difficulties.VERY_HARD,
      rarityWeights: {
        COMMON: 0,
        UNCOMMON: 0,
        RARE: 0,
        EPIC: 0,
        LEGENDARY: 0,
        RELIC: 100,
      },
      rarityCaps: { RELIC: 1, LEGENDARY: 1 },
      itemRolls: { min: 5, max: 5 },
      gold: { min: 0, max: 0 },
    };
    const r = generateDungeonLoot({
      difficultyConfig: cfg,
      catalog: bundle.catalog,
      lootPreset: preset,
      random: new SeededRandom(7),
    });
    assert.ok(r.rarities.RELIC <= 1);
    assert.equal(r.itemRolls.length, 5);
  });

  it("15. downgrade when pool empty for rarity", () => {
    const emptyRelicCatalog = {
      ...bundle.catalog,
      items: bundle.catalog.items.filter((i) => i.rarity !== "RELIC"),
    };
    const cfg = {
      ...bundle.difficulties.VERY_HARD,
      rarityWeights: {
        COMMON: 0,
        UNCOMMON: 0,
        RARE: 0,
        EPIC: 0,
        LEGENDARY: 0,
        RELIC: 100,
      },
      rarityCaps: {},
      itemRolls: { min: 3, max: 3 },
      gold: { min: 0, max: 0 },
    };
    const r = generateDungeonLoot({
      difficultyConfig: cfg,
      catalog: emptyRelicCatalog,
      lootPreset: preset,
      random: new SeededRandom(9),
    });
    assert.equal(r.rarities.RELIC, 0);
    assert.equal(r.itemRolls.length, 3);
  });

  it("16. item count respected", () => {
    for (let i = 0; i < 50; i++) {
      const r = generateDungeonLoot({
        difficultyConfig: bundle.difficulties.EASY,
        catalog: bundle.catalog,
        lootPreset: preset,
        random: new SeededRandom((4000 + i) >>> 0),
      });
      for (const item of r.itemRolls) {
        const def = bundle.catalog.items.find((x) => x.id === item.itemId)!;
        assert.ok(item.count >= def.minCount);
        assert.ok(item.count <= def.maxCount);
      }
    }
  });

  it("17. item weight respected (deterministic pick)", () => {
    const only = {
      ...bundle.catalog,
      items: [
        {
          id: "heavy",
          baseFormDesc: "a:Skyrim.esm",
          baseId: 10,
          rarity: "COMMON" as const,
          category: "MISC" as const,
          weight: 1000,
          minCount: 1,
          maxCount: 1,
          enabled: true,
        },
        {
          id: "light",
          baseFormDesc: "f:Skyrim.esm",
          baseId: 15,
          rarity: "COMMON" as const,
          category: "MISC" as const,
          weight: 1,
          minCount: 1,
          maxCount: 1,
          enabled: true,
        },
      ],
    };
    const cfg = {
      rarityWeights: {
        COMMON: 100,
        UNCOMMON: 0,
        RARE: 0,
        EPIC: 0,
        LEGENDARY: 0,
        RELIC: 0,
      },
      rarityCaps: {},
      itemRolls: { min: 20, max: 20 },
      gold: { min: 0, max: 0 },
    };
    const r = generateDungeonLoot({
      difficultyConfig: cfg,
      catalog: only,
      lootPreset: { id: "t", categories: { MISC: 1 } },
      random: new SeededRandom(1),
    });
    const heavy = r.itemRolls.filter((x) => x.itemId === "heavy").length;
    assert.ok(heavy >= 15);
  });

  it("18. category weight respected", () => {
    const catalog = {
      ...bundle.catalog,
      items: [
        {
          id: "w",
          baseFormDesc: "12eb7:Skyrim.esm",
          baseId: 0x12eb7,
          rarity: "COMMON" as const,
          category: "WEAPON" as const,
          weight: 10,
          minCount: 1,
          maxCount: 1,
          enabled: true,
        },
        {
          id: "m",
          baseFormDesc: "5ace4:Skyrim.esm",
          baseId: 0x5ace4,
          rarity: "COMMON" as const,
          category: "MATERIAL" as const,
          weight: 10,
          minCount: 1,
          maxCount: 1,
          enabled: true,
        },
      ],
    };
    const cfg = {
      rarityWeights: {
        COMMON: 100,
        UNCOMMON: 0,
        RARE: 0,
        EPIC: 0,
        LEGENDARY: 0,
        RELIC: 0,
      },
      rarityCaps: {},
      itemRolls: { min: 40, max: 40 },
      gold: { min: 0, max: 0 },
    };
    const r = generateDungeonLoot({
      difficultyConfig: cfg,
      catalog,
      lootPreset: { id: "t", categories: { WEAPON: 100, MATERIAL: 1 } },
      random: new SeededRandom(3),
    });
    const weapons = r.itemRolls.filter((x) => x.category === "WEAPON").length;
    assert.ok(weapons >= 30);
  });

  it("19. gold range respected", () => {
    const cfg = bundle.difficulties.MEDIUM;
    for (let i = 0; i < 100; i++) {
      const r = generateDungeonLoot({
        difficultyConfig: cfg,
        catalog: bundle.catalog,
        lootPreset: preset,
        random: new SeededRandom((5000 + i) >>> 0),
      });
      assert.ok(r.gold >= cfg.gold.min);
      assert.ok(r.gold <= cfg.gold.max);
    }
  });

  it("20. itemRoll range respected", () => {
    const cfg = bundle.difficulties.HARD;
    for (let i = 0; i < 100; i++) {
      const r = generateDungeonLoot({
        difficultyConfig: cfg,
        catalog: bundle.catalog,
        lootPreset: preset,
        random: new SeededRandom((6000 + i) >>> 0),
      });
      assert.ok(r.itemRolls.length >= cfg.itemRolls.min);
      assert.ok(r.itemRolls.length <= cfg.itemRolls.max);
    }
  });

  it("service generateRewards is deterministic for same seed", () => {
    const a = service.generateRewards({
      dungeonId: "d1",
      generation: 1,
      presetId: "p",
      difficulty: "MEDIUM",
      containers: [{ containerId: 10, kind: "stash" }],
      seed: 12345,
    });
    const b = service.generateRewards({
      dungeonId: "d1",
      generation: 1,
      presetId: "p",
      difficulty: "MEDIUM",
      containers: [{ containerId: 10, kind: "stash" }],
      seed: 12345,
    });
    assert.deepEqual(a.itemRolls, b.itemRolls);
    assert.equal(a.gold, b.gold);
  });
});
