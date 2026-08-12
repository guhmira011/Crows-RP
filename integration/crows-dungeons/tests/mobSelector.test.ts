import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  countByRank,
  countByTemplate,
  selectMobsForAnchors,
  validateThemePresetPools,
} from "../src/DungeonMobSelector";
import type { DungeonThemePreset } from "../src/catalogTypes";
import type { DifficultyDef } from "../src/RandomPresetSelector";
import { SeededRandom } from "../src/rng";

function theme(overrides?: Partial<DungeonThemePreset>): DungeonThemePreset {
  return {
    id: "test_theme",
    theme: "test",
    weight: 100,
    minAnchors: 2,
    maximumDifficulty: 5,
    pools: {
      "1": [{ templateId: "mob_r1", weight: 100 }],
      "2": [{ templateId: "mob_r2", weight: 100 }],
      "3": [{ templateId: "mob_r3", weight: 100 }],
    },
    ...overrides,
  };
}

function difficulty(
  id: 1 | 2 | 3 | 4 | 5,
  rankDistribution: Record<string, number>,
  extras?: Partial<DifficultyDef>,
): DifficultyDef {
  return {
    id,
    name: `D${id}`,
    weight: 100,
    rankDistribution,
    eliteRatio: 0,
    ...extras,
  };
}

describe("selectMobsForAnchors (fill-all)", () => {
  it("2 / 4 / 30 anchors → mobCount === anchorCount", () => {
    const preset = theme();
    const diff = difficulty(2, { "1": 0.5, "2": 0.5 });
    for (const n of [2, 4, 30]) {
      const mobs = selectMobsForAnchors({
        preset,
        difficulty: diff,
        anchorCount: n,
        random: new SeededRandom(7),
      });
      assert.equal(mobs.length, n);
    }
  });

  it("maxPerRun is respected", () => {
    const preset = theme({
      pools: {
        "1": [
          { templateId: "boss", weight: 1000, maxPerRun: 2 },
          { templateId: "fodder", weight: 1 },
        ],
      },
    });
    const mobs = selectMobsForAnchors({
      preset,
      difficulty: difficulty(1, { "1": 1 }),
      anchorCount: 20,
      random: new SeededRandom(1),
    });
    const counts = countByTemplate(mobs);
    assert.ok((counts.boss || 0) <= 2);
    assert.equal(mobs.length, 20);
    assert.ok((counts.fodder || 0) >= 18);
  });

  it("same seed → same composition", () => {
    const preset = theme();
    const diff = difficulty(3, { "1": 0.2, "2": 0.5, "3": 0.3 });
    const a = selectMobsForAnchors({
      preset,
      difficulty: diff,
      anchorCount: 12,
      random: new SeededRandom(99),
    });
    const b = selectMobsForAnchors({
      preset,
      difficulty: diff,
      anchorCount: 12,
      random: new SeededRandom(99),
    });
    assert.deepEqual(a, b);
  });

  it("empty pools rejected via validateThemePresetPools", () => {
    assert.throws(
      () =>
        validateThemePresetPools({
          id: "empty",
          theme: "x",
          weight: 1,
          pools: {},
        }),
      /pools must have at least one entry/,
    );
    assert.throws(
      () =>
        validateThemePresetPools({
          id: "all_capped",
          theme: "x",
          weight: 1,
          pools: {
            "1": [{ templateId: "a", weight: 1, maxPerRun: 1 }],
          },
        }),
      /omit maxPerRun/,
    );
  });

  it("rank distribution loaded from difficulty", () => {
    const preset = theme({
      pools: {
        "1": [{ templateId: "r1", weight: 100 }],
        "5": [{ templateId: "r5", weight: 100 }],
      },
    });
    // Strongly prefer rank 5
    const mobs = selectMobsForAnchors({
      preset,
      difficulty: difficulty(5, { "1": 0.01, "5": 0.99 }),
      anchorCount: 200,
      random: new SeededRandom(42),
    });
    const byRank = countByRank(mobs);
    assert.ok((byRank["5"] || 0) > 150, `expected mostly rank 5, got ${JSON.stringify(byRank)}`);
    assert.equal(mobs.length, 200);
  });
});
