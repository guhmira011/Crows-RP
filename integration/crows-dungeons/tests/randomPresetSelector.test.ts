import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  RandomPresetSelector,
  type DifficultyDef,
  type RandomDungeonPreset,
  classifyCapacity,
  getDungeonCapacity,
} from "../src/RandomPresetSelector";
import { SeededRandom } from "../src/rng";

const difficulties: DifficultyDef[] = [
  { id: 1, name: "VERY_EASY", mobCount: 4, weight: 20, rankDistribution: { "1": 1 }, eliteCount: 0 },
  { id: 2, name: "EASY", mobCount: 6, weight: 30, rankDistribution: { "1": 1 }, eliteCount: 0 },
  { id: 3, name: "MEDIUM", mobCount: 8, weight: 30, rankDistribution: { "2": 1 }, eliteCount: 0 },
  { id: 4, name: "HARD", mobCount: 10, weight: 15, rankDistribution: { "3": 1 }, eliteCount: 1 },
  { id: 5, name: "VERY_HARD", mobCount: 12, weight: 5, rankDistribution: { "4": 1 }, eliteCount: 2 },
];

function preset(
  id: string,
  difficulty: 1 | 2 | 3 | 4 | 5,
  requiredAnchors: number,
  weight = 100,
): RandomDungeonPreset {
  return {
    id,
    theme: "test",
    difficulty,
    weight,
    requiredAnchors,
    groups: [{ templateId: "skeever", count: requiredAnchors }],
  };
}

describe("RandomPresetSelector", () => {
  it("filters by anchorCount", () => {
    const presets = [
      preset("a4", 1, 4),
      preset("a6", 2, 6),
      preset("a8", 3, 8),
      preset("a10", 4, 10),
      preset("a12", 5, 12),
    ];
    const sel = new RandomPresetSelector({
      presets,
      difficulties,
      random: new SeededRandom(1),
    });
    const r4 = sel.select(4);
    assert.equal(r4.ok, true);
    if (r4.ok) assert.ok(r4.preset.requiredAnchors <= 4);

    const r8 = sel.select(8);
    assert.equal(r8.ok, true);
    if (r8.ok) assert.ok(r8.preset.requiredAnchors <= 8);

    const r12 = sel.select(12);
    assert.equal(r12.ok, true);
    if (r12.ok) assert.ok(r12.preset.requiredAnchors <= 12);
  });

  it("4 anchors only picks <=4", () => {
    const sel = new RandomPresetSelector({
      presets: [preset("tiny", 1, 4), preset("big", 5, 12)],
      difficulties,
      random: new SeededRandom(42),
    });
    for (let i = 0; i < 20; i++) {
      const r = sel.select(4);
      assert.equal(r.ok, true);
      if (r.ok) assert.equal(r.preset.id, "tiny");
    }
  });

  it("ignores difficulties without candidates and renormalizes", () => {
    const sel = new RandomPresetSelector({
      presets: [preset("d1", 1, 4), preset("d2", 2, 6)],
      difficulties,
      random: new SeededRandom(7),
    });
    const r = sel.select(6);
    assert.equal(r.ok, true);
    if (r.ok) assert.ok([1, 2].includes(r.difficulty));
  });

  it("anti-repeat skips last when alternatives exist", () => {
    const presets = [
      preset("a", 1, 4, 100),
      preset("b", 1, 4, 100),
    ];
    const sel = new RandomPresetSelector({
      presets,
      difficulties,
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
      presets: [preset("only", 1, 4)],
      difficulties,
      random: new SeededRandom(1),
    });
    const r = sel.select(4, "only");
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.preset.id, "only");
  });

  it("no candidates → failure", () => {
    const sel = new RandomPresetSelector({
      presets: [preset("need12", 5, 12)],
      difficulties,
      random: new SeededRandom(1),
    });
    const r = sel.select(3);
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.reason, /no_eligible_presets/);
  });

  it("respects preset weights deterministically", () => {
    const sel = new RandomPresetSelector({
      presets: [
        preset("heavy", 1, 4, 1000),
        preset("light", 1, 4, 1),
      ],
      difficulties: [
        { id: 1, name: "VERY_EASY", mobCount: 4, weight: 100, rankDistribution: { "1": 1 }, eliteCount: 0 },
      ],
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

  it("2 anchors → only tiny-sized presets; 1 anchor → fail", () => {
    const sel = new RandomPresetSelector({
      presets: [
        preset("tiny_a", 1, 2, 100),
        preset("tiny_b", 1, 2, 80),
        preset("norm4", 1, 4, 100),
        preset("hard12", 5, 12, 100),
      ],
      difficulties,
      random: new SeededRandom(3),
    });
    for (let i = 0; i < 30; i++) {
      const r = sel.select(2);
      assert.equal(r.ok, true);
      if (r.ok) {
        assert.ok(r.preset.requiredAnchors <= 2);
        assert.ok(["tiny_a", "tiny_b"].includes(r.preset.id));
        assert.equal(r.difficulty, 1);
      }
    }
    const r3 = sel.select(3);
    assert.equal(r3.ok, true);
    if (r3.ok) assert.ok(r3.preset.requiredAnchors <= 3);

    const r1 = sel.select(1);
    assert.equal(r1.ok, false);
    if (!r1.ok) assert.match(r1.reason, /no_eligible_presets/);
  });

  it("4 anchors may pick tiny or size-4 VERY_EASY", () => {
    const sel = new RandomPresetSelector({
      presets: [
        preset("tiny_a", 1, 2, 100),
        preset("size4", 1, 4, 100),
        preset("size6", 2, 6, 100),
      ],
      difficulties,
      random: new SeededRandom(11),
    });
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const r = sel.select(4);
      assert.equal(r.ok, true);
      if (r.ok) {
        assert.ok(r.preset.requiredAnchors <= 4);
        assert.notEqual(r.preset.id, "size6");
        seen.add(r.preset.id);
      }
    }
    assert.ok(seen.has("tiny_a") || seen.has("size4"));
  });

  it("anti-repeat between two tiny presets", () => {
    const sel = new RandomPresetSelector({
      presets: [preset("tiny_skeever", 1, 2, 100), preset("tiny_wolf", 1, 2, 80)],
      difficulties,
      random: new SeededRandom(42),
    });
    let last: string | null = null;
    for (let i = 0; i < 40; i++) {
      const r = sel.select(2, last);
      assert.equal(r.ok, true);
      if (r.ok) {
        if (last) assert.notEqual(r.preset.id, last);
        last = r.preset.id;
      }
    }
  });

  it("capacity helpers", () => {
    assert.equal(getDungeonCapacity(8), 8);
    assert.equal(classifyCapacity(2), "TINY");
    assert.equal(classifyCapacity(5), "SMALL");
    assert.equal(classifyCapacity(8), "MEDIUM");
    assert.equal(classifyCapacity(11), "LARGE");
    assert.equal(classifyCapacity(20), "HUGE");
  });
});
