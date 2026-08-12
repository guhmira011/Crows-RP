import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  RandomPresetSelector,
  type DifficultyDef,
  type RandomDungeonPreset,
  classifyCapacity,
  getDungeonCapacity,
  resolveMinAnchors,
  DEFAULT_MIN_ANCHORS,
} from "../src/RandomPresetSelector";
import { selectMobsForAnchors } from "../src/DungeonMobSelector";
import { SeededRandom } from "../src/rng";

function diff(
  id: 1 | 2 | 3 | 4 | 5,
  weight: number,
  extras?: Partial<DifficultyDef>,
): DifficultyDef {
  const names: Record<number, string> = {
    1: "VERY_EASY",
    2: "EASY",
    3: "MEDIUM",
    4: "HARD",
    5: "VERY_HARD",
  };
  return {
    id,
    name: names[id]!,
    weight,
    rankDistribution: { "1": 1 },
    eliteRatio: id >= 4 ? 0.1 : 0,
    ...extras,
  };
}

const difficulties: DifficultyDef[] = [
  diff(1, 20),
  diff(2, 30),
  diff(3, 30),
  diff(4, 15),
  diff(5, 5),
];

function themePreset(
  id: string,
  weight = 100,
  minAnchors = DEFAULT_MIN_ANCHORS,
  maximumDifficulty: 1 | 2 | 3 | 4 | 5 = 5,
): RandomDungeonPreset {
  return {
    id,
    theme: "test",
    weight,
    minAnchors,
    maximumDifficulty,
    pools: {
      "1": [{ templateId: "skeever", weight: 100 }],
      "2": [{ templateId: "skeever", weight: 100 }],
      "3": [{ templateId: "skeever", weight: 100 }],
      "4": [{ templateId: "skeever", weight: 100 }],
      "5": [{ templateId: "skeever", weight: 100 }],
    },
  };
}

/** Themes that support all difficulties via pools + maximumDifficulty. */
function fullCatalog(): RandomDungeonPreset[] {
  return [
    themePreset("cave"),
    themePreset("draugr"),
    themePreset("falmer"),
  ];
}

describe("RandomPresetSelector (fill-all era)", () => {
  it("2 anchors can get VERY_HARD", () => {
    const sel = new RandomPresetSelector({
      presets: fullCatalog(),
      difficulties,
      random: new SeededRandom(1),
    });
    const seen = new Set<number>();
    for (let i = 0; i < 500; i++) {
      const r = sel.select(2);
      assert.equal(r.ok, true);
      if (r.ok) seen.add(r.difficulty);
    }
    assert.ok(seen.has(5), "expected VERY_HARD on 2-anchor CELL");
    assert.deepEqual([...seen].sort(), [1, 2, 3, 4, 5]);
  });

  it("30 anchors can get VERY_EASY", () => {
    const sel = new RandomPresetSelector({
      presets: fullCatalog(),
      difficulties,
      random: new SeededRandom(2),
    });
    const seen = new Set<number>();
    for (let i = 0; i < 500; i++) {
      const r = sel.select(30);
      assert.equal(r.ok, true);
      if (r.ok) seen.add(r.difficulty);
    }
    assert.ok(seen.has(1), "expected VERY_EASY on 30-anchor CELL");
    assert.deepEqual([...seen].sort(), [1, 2, 3, 4, 5]);
  });

  it("weights ~20/30/30/15/5 independent of anchors", () => {
    const expected: Record<number, number> = {
      1: 0.2,
      2: 0.3,
      3: 0.3,
      4: 0.15,
      5: 0.05,
    };
    const countsFor = (anchors: number) => {
      const sel = new RandomPresetSelector({
        presets: fullCatalog(),
        difficulties,
        random: new SeededRandom(42),
      });
      const counts = new Map<number, number>();
      for (let i = 0; i < 5000; i++) {
        const r = sel.select(anchors);
        assert.equal(r.ok, true);
        if (r.ok) counts.set(r.difficulty, (counts.get(r.difficulty) || 0) + 1);
      }
      return counts;
    };
    const a2 = countsFor(2);
    const a30 = countsFor(30);
    for (const id of [1, 2, 3, 4, 5]) {
      const p2 = (a2.get(id) || 0) / 5000;
      const p30 = (a30.get(id) || 0) / 5000;
      assert.ok(
        Math.abs(p2 - p30) < 0.03,
        `diff ${id}: 2anchors=${p2} vs 30anchors=${p30}`,
      );
      assert.ok(
        Math.abs(p2 - expected[id]!) < 0.04,
        `diff ${id}: got ${p2}, expected ~${expected[id]}`,
      );
    }
  });

  it("themes use pools not groups; difficulty not on preset", () => {
    for (const p of fullCatalog()) {
      assert.ok(p.pools && Object.keys(p.pools).length > 0);
      assert.equal(p.groups, undefined);
      assert.equal(p.difficulty, undefined);
      assert.ok(p.maximumDifficulty != null);
    }
  });

  it("mobCount is NOT from difficulty — always anchorCount", () => {
    const preset = themePreset("only");
    const hard = diff(5, 100, {
      mobCount: 12,
      rankDistribution: { "5": 1 },
    });
    for (const anchors of [2, 8, 30]) {
      const mobs = selectMobsForAnchors({
        preset,
        difficulty: hard,
        anchorCount: anchors,
        random: new SeededRandom(3),
      });
      assert.equal(mobs.length, anchors);
      assert.notEqual(mobs.length, hard.mobCount);
    }
  });

  it("0 and 1 anchors are invalid", () => {
    const sel = new RandomPresetSelector({
      presets: fullCatalog(),
      difficulties,
      random: new SeededRandom(1),
    });
    assert.equal(sel.select(0).ok, false);
    assert.equal(sel.select(1).ok, false);
  });

  it("difficulty roll fails closed when no theme supports it", () => {
    // Themes only support up to EASY (2); rolling VERY_HARD fails closed.
    const presets = [
      themePreset("easy_only", 100, 2, 2),
    ];
    const sel = new RandomPresetSelector({
      presets,
      difficulties: [
        diff(5, 1000),
        diff(2, 1),
      ],
      random: new SeededRandom(9),
    });
    let fails = 0;
    let easyOk = 0;
    for (let i = 0; i < 100; i++) {
      const r = sel.select(4);
      if (!r.ok) {
        fails += 1;
        assert.match(r.reason, /difficulty_/);
      } else {
        assert.equal(r.difficulty, 2);
        easyOk += 1;
      }
    }
    assert.ok(fails > 50, `expected mostly fail-closed, fails=${fails}`);
    assert.ok(easyOk >= 0);
  });

  it("anti-repeat skips last when alternatives exist", () => {
    const presets = [themePreset("a", 100), themePreset("b", 100)];
    const sel = new RandomPresetSelector({
      presets,
      difficulties: [diff(1, 100)],
      random: new SeededRandom(99),
    });
    const seen = new Set<string>();
    for (let i = 0; i < 30; i++) {
      const r = sel.select(4, "a");
      assert.equal(r.ok, true);
      if (r.ok) seen.add(r.preset.id);
    }
    assert.equal(seen.has("a"), false);
    assert.equal(seen.has("b"), true);
  });

  it("allows repeat when only one eligible", () => {
    const sel = new RandomPresetSelector({
      presets: [themePreset("only")],
      difficulties: [diff(1, 100)],
      random: new SeededRandom(1),
    });
    const r = sel.select(4, "only");
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.preset.id, "only");
  });

  it("respects preset weights deterministically", () => {
    const sel = new RandomPresetSelector({
      presets: [themePreset("heavy", 1000), themePreset("light", 1)],
      difficulties: [diff(1, 100)],
      random: new SeededRandom(123),
    });
    let heavy = 0;
    for (let i = 0; i < 50; i++) {
      const r = sel.select(4);
      assert.equal(r.ok, true);
      if (r.ok && r.preset.id === "heavy") heavy += 1;
    }
    assert.ok(heavy >= 45, `expected heavy dominance, got ${heavy}/50`);
  });

  it("resolveMinAnchors defaults to 2; requiredAnchors ignored", () => {
    assert.equal(resolveMinAnchors({}), DEFAULT_MIN_ANCHORS);
    assert.equal(resolveMinAnchors({ requiredAnchors: 12 }), DEFAULT_MIN_ANCHORS);
    assert.equal(resolveMinAnchors({ minAnchors: 3 }), 3);
  });

  it("capacity helpers", () => {
    assert.equal(getDungeonCapacity(8), 8);
    assert.equal(classifyCapacity(1), "INVALID");
    assert.equal(classifyCapacity(2), "SMALL");
    assert.equal(classifyCapacity(8), "MEDIUM");
    assert.equal(classifyCapacity(15), "LARGE");
    assert.equal(classifyCapacity(25), "HUGE");
    assert.equal(classifyCapacity(40), "MASSIVE");
  });
});
