import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  defaultMobRecoveryConfig,
  isVoidPosition,
  nearestAnchorPosToPlayers,
  pickHostNudgePos,
  pickVoidRecoveryPos,
  anyPlayerNearby,
} from "../src/DungeonMobRecovery";

describe("DungeonMobRecovery", () => {
  const cfg = defaultMobRecoveryConfig();

  it("detects void by Z drop", () => {
    assert.equal(
      isVoidPosition({
        actual: { x: 100, y: 0, z: -5000 },
        expected: { x: 100, y: 0, z: 1600 },
        config: cfg,
      }),
      true,
    );
    assert.equal(
      isVoidPosition({
        actual: { x: 100, y: 0, z: 1550 },
        expected: { x: 100, y: 0, z: 1600 },
        config: cfg,
      }),
      false,
    );
  });

  it("picks nearest anchor to players for void respawn", () => {
    const anchors = [
      { x: 0, y: 0, z: 100 },
      { x: 5000, y: 0, z: 100 },
      { x: 1000, y: 0, z: 100 },
    ];
    const pos = pickVoidRecoveryPos({
      expected: anchors[1]!,
      players: [{ x: 900, y: 0, z: 100 }],
      anchors,
    });
    assert.deepEqual(pos, anchors[2]);
  });

  it("host nudge places near nearest player", () => {
    const nudge = pickHostNudgePos({
      current: { x: 7000, y: 0, z: 1600 },
      players: [
        { x: 100, y: 0, z: 1600 },
        { x: 5000, y: 0, z: 1600 },
      ],
      floorZ: 1600,
    });
    assert.ok(Math.abs(nudge.x - 5150) < 1);
    assert.equal(nudge.z, 1600);
  });

  it("anyPlayerNearby respects distance", () => {
    assert.equal(
      anyPlayerNearby({ x: 0, y: 0, z: 0 }, [{ x: 100, y: 0, z: 0 }], 200),
      true,
    );
    assert.equal(
      anyPlayerNearby({ x: 0, y: 0, z: 0 }, [{ x: 5000, y: 0, z: 0 }], 200),
      false,
    );
  });

  it("nearestAnchorPosToPlayers", () => {
    const n = nearestAnchorPosToPlayers(
      [
        { x: 0, y: 0, z: 0 },
        { x: 10, y: 0, z: 0 },
      ],
      [{ x: 9, y: 0, z: 0 }],
    );
    assert.deepEqual(n, { x: 10, y: 0, z: 0 });
  });
});
