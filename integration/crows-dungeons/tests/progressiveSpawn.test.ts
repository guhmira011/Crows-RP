import assert from "node:assert/strict";
import * as path from "node:path";
import { describe, it } from "node:test";
import { DungeonCatalog } from "../src/DungeonCatalog";
import { GlobalDungeonManager } from "../src/GlobalDungeonManager";
import { DungeonPresetRegistry } from "../src/DungeonPresetRegistry";
import { DungeonRewardService } from "../src/rewards/index";
import {
  defaultRewardsDir,
  loadRewardConfigBundle,
} from "../src/rewards/rewardConfigLoader";
import type { CatalogAnchor } from "../src/catalogTypes";
import type { DifficultyDef } from "../src/RandomPresetSelector";
import type { DungeonConfig, SkyMpDungeonApi } from "../src/types";
import { SeededRandom } from "../src/rng";
import {
  progressiveClearReady,
  selectProgressiveSpawnSlots,
  buildAnchorsByRef,
  defaultProgressiveSpawnConfig,
} from "../src/ProgressiveSpawnScheduler";
import type { PlannedDungeonMob } from "../src/types";

const PKG_ROOT = path.join(__dirname, "..", "..");
const rewardBundle = loadRewardConfigBundle(defaultRewardsDir(PKG_ROOT));

function makeAnchors(n: number, spacing = 1000): CatalogAnchor[] {
  const out: CatalogAnchor[] = [];
  for (let i = 0; i < n; i++) {
    const hex = (0xa00 + i).toString(16);
    out.push({
      referenceFormDesc: `${hex}:Skyrim.esm`,
      baseFormDesc: `23ab7:Skyrim.esm`,
      position: { x: i * spacing, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
    });
  }
  return out;
}

function makeCatalog(anchors: CatalogAnchor[]) {
  return new DungeonCatalog({
    version: 1,
    generatedAt: "t",
    loadOrder: ["Skyrim.esm"],
    plugins: [{ name: "Skyrim.esm", size: 1, lastWriteTimeUtc: "t" }],
    cells: [
      {
        cellFormDesc: "b6be6:Skyrim.esm",
        editorId: "EmbershardMine01",
        interior: true,
        anchors,
      },
    ],
  });
}

function makePresets() {
  const p = new DungeonPresetRegistry();
  p.registerPreset({
    id: "hard_pack",
    theme: "test",
    weight: 100,
    minAnchors: 2,
    maximumDifficulty: 5,
    pools: {
      "3": [{ templateId: "skeever", weight: 100 }],
    },
  });
  p.registerTemplate({
    templateId: "skeever",
    baseFormId: "0x00023AB7",
    baseFormDesc: "23ab7:Skyrim.esm",
  });
  return p;
}

function createMp(opts?: {
  failConfirm?: "wrong_cell" | "disabled" | "dead";
  failAfter?: number;
}): SkyMpDungeonApi & {
  disabled: Set<number>;
  placed: number[];
  dead: Set<number>;
  loc: Record<number, { cellOrWorldDesc: string; pos: number[]; rot: number[] }>;
  setOnline: (ids: number[]) => void;
  setPlayerPos: (actorId: number, pos: [number, number, number], cell?: string) => void;
  setActorNeighbors: (actorId: number, neighbors: number[]) => void;
} {
  const ids: Record<string, number> = {
    "chest:skyrim.esm": 0xc001,
    "b6be6:skyrim.esm": 0xb6be6,
  };
  for (let i = 0; i < 80; i++) {
    ids[`${(0xa00 + i).toString(16)}:skyrim.esm`] = 0xa00 + i;
  }
  let nextId = 0xf000;
  const disabled = new Set<number>();
  const placed: number[] = [];
  const inventories: Record<number, { entries: Array<Record<string, unknown>> }> =
    {
      0xc001: { entries: [{ baseId: 1, count: 1, name: "VanillaBaseline" }] },
    };
  const privateProps: Record<number, Record<string, unknown>> = {};
  const dead = new Set<number>();
  const loc: Record<
    number,
    { cellOrWorldDesc: string; pos: number[]; rot: number[] }
  > = {};
  let online: number[] = [];
  const actorNeighbors: Record<number, number[]> = {};
  let placeCount = 0;

  return {
    disabled,
    placed,
    dead,
    loc,
    setOnline(idsIn) {
      online = idsIn;
    },
    setPlayerPos(actorId, pos, cell = "b6be6:Skyrim.esm") {
      loc[actorId] = {
        cellOrWorldDesc: cell,
        pos: [...pos],
        rot: [0, 0, 0],
      };
    },
    setActorNeighbors(actorId, neighbors) {
      actorNeighbors[actorId] = [...neighbors];
    },
    getIdFromDesc(desc: string) {
      const key = String(desc).toLowerCase();
      if (key in ids) return ids[key]!;
      throw new Error(`unknown desc ${desc}`);
    },
    place() {
      placeCount += 1;
      const id = nextId++;
      placed.push(id);
      if (opts?.failConfirm === "disabled" && placeCount > (opts.failAfter ?? 0)) {
        disabled.add(id);
      }
      if (opts?.failConfirm === "dead" && placeCount > (opts.failAfter ?? 0)) {
        dead.add(id);
      }
      return id;
    },
    getUserByActor() {
      return 1;
    },
    get(formId, prop) {
      if (formId === 0 && prop === "onlinePlayers") return online;
      if (prop === "isDead") return dead.has(formId);
      if (prop === "isDisabled") return disabled.has(formId);
      if (prop === "inventory") return inventories[formId] ?? { entries: [] };
      if (prop === "type") return "MpActor";
      if (prop === "actorNeighbors") return actorNeighbors[formId] ?? [];
      if (prop === "hoster") return undefined;
      if (prop === "worldOrCellDesc") {
        return loc[formId]?.cellOrWorldDesc || "b6be6:Skyrim.esm";
      }
      if (prop === "locationalData") {
        if (opts?.failConfirm === "wrong_cell" && placed.includes(formId)) {
          return {
            cellOrWorldDesc: "deadcell:Skyrim.esm",
            pos: loc[formId]?.pos || [0, 0, 0],
            rot: [0, 0, 0],
          };
        }
        return (
          loc[formId] || {
            cellOrWorldDesc: "b6be6:Skyrim.esm",
            pos: [0, 0, 0],
            rot: [0, 0, 0],
          }
        );
      }
      if (prop === "private.crowsDungeonReward") {
        return privateProps[formId]?.["private.crowsDungeonReward"];
      }
      return undefined;
    },
    set(formId, prop, value) {
      if (prop === "isDisabled" && value === true) disabled.add(Number(formId));
      if (prop === "isDead" && value === true) dead.add(Number(formId));
      if (prop === "locationalData" && value && typeof value === "object") {
        const v = value as {
          cellOrWorldDesc?: string;
          pos?: number[];
          rot?: number[];
        };
        loc[formId] = {
          cellOrWorldDesc: String(v.cellOrWorldDesc || "b6be6:Skyrim.esm"),
          pos: Array.isArray(v.pos) ? [...v.pos] : [0, 0, 0],
          rot: Array.isArray(v.rot) ? [...v.rot] : [0, 0, 0],
        };
      }
      if (prop === "inventory") {
        inventories[formId] = value as (typeof inventories)[number];
      }
      if (prop === "private.crowsDungeonReward") {
        if (!privateProps[formId]) privateProps[formId] = {};
        privateProps[formId]![prop] = value;
      }
    },
  };
}

const hardDiff: DifficultyDef[] = [
  {
    id: 4,
    name: "HARD",
    weight: 100,
    rankDistribution: { "3": 1 },
    eliteRatio: 0.1,
  },
];

function setupProgressive(opts: {
  anchors: number;
  maxActive?: number;
  minDist?: number;
  maxDist?: number;
  cleanupSec?: number;
  maxRetries?: number;
  difficulties?: DifficultyDef[];
  failConfirm?: "wrong_cell" | "disabled" | "dead";
  failAfter?: number;
  now?: { value: number };
}) {
  const now = opts.now ?? { value: 1_000_000 };
  const mp = createMp({
    failConfirm: opts.failConfirm,
    failAfter: opts.failAfter,
  });
  const events: Array<Record<string, unknown>> = [];
  const xpCalls: unknown[] = [];
  const manager = new GlobalDungeonManager({
    mp,
    catalog: makeCatalog(makeAnchors(opts.anchors)),
    presets: makePresets(),
    difficulties: opts.difficulties ?? hardDiff,
    random: new SeededRandom(42),
    rewardService: new DungeonRewardService(rewardBundle),
    combatApi: {
      async reportKill(payload) {
        xpCalls.push(payload);
        return {};
      },
    },
    resolveCharacterId: () => "char-1",
    clock: { now: () => now.value },
    log: (m) => {
      try {
        events.push(JSON.parse(m));
      } catch {
        /* ignore */
      }
    },
  });

  const config: DungeonConfig = {
    dungeonId: "prog_cave",
    enabled: true,
    mode: "preset",
    objective: { type: "CLEAR_ALL" },
    cell: "b6be6:Skyrim.esm",
    preset: "hard_pack",
    fillAllAnchors: true,
    actors: [],
    stashes: [{ stashId: "main", reference: "chest:Skyrim.esm" }],
    reset: { delaySeconds: 1, requireEmptyCell: false },
    lazySpawn: false,
    spawnMode: "progressive",
    progressiveSpawn: {
      maxActiveMobs: opts.maxActive ?? 6,
      minSpawnDistance: opts.minDist ?? 0,
      maxSpawnDistance: opts.maxDist ?? 50_000,
      spawnCheckMs: 1,
      corpseCleanupDelaySeconds: opts.cleanupSec ?? 10,
      maxSpawnRetries: opts.maxRetries ?? 2,
      recovery: {
        enabled: true,
        checkMs: 1,
        voidZDropUnits: 800,
        hostNearbyDistance: 4000,
        hostMissingMs: 100,
        hostNudgeCooldownMs: 50,
      },
    },
  };
  const rt = manager.registerDungeon(config);
  return { mp, manager, events, rt, now, xpCalls };
}

describe("progressive spawn — planning", () => {
  it("29 anchors → 29 planned; difficulty does not change target", () => {
    const a = setupProgressive({ anchors: 29, difficulties: hardDiff });
    assert.equal(a.rt.state, "ACTIVE");
    assert.equal(a.rt.runPlan?.totalMobs, 29);
    assert.equal(a.rt.runPlan?.anchorCount, 29);
    assert.equal(a.rt.progressive?.planned.length, 29);
    // Difficulty may be unset/fixed-path; quantity must still equal anchors.
    assert.equal(a.rt.runMobs.length, 6);
  });

  it("4 anchors → 4 planned; each anchor once", () => {
    const { rt } = setupProgressive({ anchors: 4, maxActive: 2 });
    assert.equal(rt.progressive?.planned.length, 4);
    const refs = rt.progressive!.planned.map((p) => p.anchorReference);
    assert.equal(new Set(refs).size, 4);
  });

  it("same seed → same composition", () => {
    const a = setupProgressive({ anchors: 8 });
    const b = setupProgressive({ anchors: 8 });
    assert.deepEqual(
      a.rt.progressive!.planned.map((p) => [p.templateId, p.anchorReference]),
      b.rt.progressive!.planned.map((p) => [p.templateId, p.anchorReference]),
    );
  });
});

describe("progressive spawn — scheduler pure", () => {
  function pending(n: number): PlannedDungeonMob[] {
    return Array.from({ length: n }, (_, i) => ({
      slot: i,
      templateId: "skeever",
      anchorReference: `${(0xa00 + i).toString(16)}:skyrim.esm`,
      status: "PENDING" as const,
      spawnRetries: 0,
    }));
  }

  it("respects maxActive and prefers nearer in-band anchors", () => {
    const anchors = makeAnchors(5, 1000);
    const res = selectProgressiveSpawnSlots({
      planned: pending(5),
      anchorsByRef: buildAnchorsByRef(anchors),
      playerPositions: [{ x: 0, y: 0, z: 0 }],
      maxActiveMobs: 2,
      activeAliveCount: 0,
      config: { minSpawnDistance: 500, maxSpawnDistance: 5000 },
    });
    assert.equal(res.slots.length, 2);
    // distances 1000 and 2000 are in band; 0 is below min
    assert.deepEqual(res.slots, [1, 2]);
  });

  it("avoids below min; waits above max; fallback when active=0", () => {
    const anchors = makeAnchors(3, 10_000);
    const wait = selectProgressiveSpawnSlots({
      planned: pending(3),
      anchorsByRef: buildAnchorsByRef(anchors),
      playerPositions: [{ x: 0, y: 0, z: 0 }],
      maxActiveMobs: 6,
      activeAliveCount: 2,
      config: { minSpawnDistance: 800, maxSpawnDistance: 5000 },
    });
    assert.equal(wait.slots.length, 0);

    const fb = selectProgressiveSpawnSlots({
      planned: pending(3),
      anchorsByRef: buildAnchorsByRef(anchors),
      playerPositions: [{ x: 0, y: 0, z: 0 }],
      maxActiveMobs: 6,
      activeAliveCount: 0,
      config: { minSpawnDistance: 800, maxSpawnDistance: 5000 },
    });
    assert.equal(fb.usedFallback, true);
    assert.equal(fb.slots.length, 1);
  });

  it("multiplayer uses nearest player; ignores other cell", () => {
    const anchors = makeAnchors(4, 1000);
    // player A at 0, player B at 3000 — should prefer slots near either
    const res = selectProgressiveSpawnSlots({
      planned: pending(4),
      anchorsByRef: buildAnchorsByRef(anchors),
      playerPositions: [
        { x: 0, y: 0, z: 0 },
        { x: 3000, y: 0, z: 0 },
      ],
      maxActiveMobs: 2,
      activeAliveCount: 0,
      config: { minSpawnDistance: 0, maxSpawnDistance: 1500 },
    });
    assert.ok(res.slots.includes(0) || res.slots.includes(1));
    assert.ok(res.slots.includes(2) || res.slots.includes(3));
  });
});

describe("progressive spawn — lifecycle", () => {
  it("initial materialization respects maxActive", () => {
    const { rt, mp } = setupProgressive({ anchors: 29, maxActive: 6 });
    assert.equal(rt.state, "ACTIVE");
    assert.ok(rt.runMobs.length <= 6);
    assert.equal(rt.runMobs.length, 6);
    assert.equal(mp.placed.length, 6);
    const pending = rt.progressive!.planned.filter((p) => p.status === "PENDING");
    assert.equal(pending.length, 23);
  });

  it("death frees slot and spawns more; partial clear blocked", () => {
    const { rt, manager, mp, events } = setupProgressive({
      anchors: 10,
      maxActive: 6,
    });
    assert.equal(rt.runMobs.length, 6);
    const firstTwo = rt.runMobs.slice(0, 2).map((m) => m.formId);
    for (const id of firstTwo) {
      mp.dead.add(id);
      manager.onActorDeath(id, 1);
    }
    assert.equal(rt.state, "ACTIVE");
    assert.ok(!events.some((e) => e.event === "dungeon_cleared"));
    assert.equal(rt.runMobs.filter((m) => !m.dead).length, 6);
    assert.equal(rt.runMobs.length, 8);
  });

  it("clear only when all planned spawned and dead", () => {
    const { rt, manager, mp, events } = setupProgressive({
      anchors: 8,
      maxActive: 6,
      minDist: 0,
      maxDist: 100000,
    });
    // Drain until all spawned + dead
    let guard = 0;
    while (rt.state === "ACTIVE" && guard++ < 100) {
      const alive = rt.runMobs.filter((m) => !m.dead);
      if (!alive.length) {
        manager.tick();
        continue;
      }
      for (const m of alive) {
        mp.dead.add(m.formId);
        manager.onActorDeath(m.formId, 1);
      }
    }
    assert.equal(rt.state, "CLEARED");
    assert.ok(events.some((e) => e.event === "dungeon_cleared"));
    assert.equal(rt.runMobs.length, 8);
    assert.ok(rt.runMobs.every((m) => m.dead));
  });

  it("6 dead with pending does not clear", () => {
    const { rt, manager, mp } = setupProgressive({ anchors: 12, maxActive: 6 });
    for (const m of [...rt.runMobs]) {
      mp.dead.add(m.formId);
      manager.onActorDeath(m.formId, 1);
    }
    assert.equal(rt.state, "ACTIVE");
    assert.ok(
      progressiveClearReady({
        targetMobCount: 12,
        planned: rt.progressive!.planned,
        runMobs: rt.runMobs,
        generation: rt.generation,
      }) === false,
    );
  });

  it("corpse cleanup disables after delay without changing totalDead", () => {
    const now = { value: 1_000_000 };
    const { rt, manager, mp } = setupProgressive({
      anchors: 8,
      maxActive: 6,
      cleanupSec: 10,
      now,
    });
    const victim = rt.runMobs[0]!;
    mp.dead.add(victim.formId);
    manager.onActorDeath(victim.formId, 1);
    const deadBefore = rt.runMobs.filter((m) => m.dead).length;
    assert.equal(mp.disabled.has(victim.formId), false);
    now.value += 11_000;
    manager.tick();
    assert.equal(mp.disabled.has(victim.formId), true);
    assert.equal(rt.runMobs.filter((m) => m.dead).length, deadBefore);
  });

  it("reconciliation marks engine-dead spawned mobs", () => {
    const { rt, manager, mp, events } = setupProgressive({
      anchors: 8,
      maxActive: 6,
    });
    const victim = rt.runMobs[0]!;
    mp.dead.add(victim.formId);
    manager.tick();
    assert.equal(victim.dead, true);
    assert.ok(events.some((e) => e.event === "dungeon_death_reconciled"));
  });

  it("duplicate death is idempotent", () => {
    const { rt, manager, mp, xpCalls } = setupProgressive({
      anchors: 8,
      maxActive: 6,
    });
    const victim = rt.runMobs[0]!;
    mp.dead.add(victim.formId);
    manager.onActorDeath(victim.formId, 1);
    manager.onActorDeath(victim.formId, 1);
    assert.equal(xpCalls.length, 1);
  });

  it("wrong cell confirm → retry then INVALID", () => {
    const { rt } = setupProgressive({
      anchors: 4,
      maxActive: 2,
      maxRetries: 0,
      failConfirm: "wrong_cell",
    });
    assert.equal(rt.state, "INVALID");
  });

  it("multiplayer distance uses players in cell", () => {
    const { rt, manager, mp } = setupProgressive({
      anchors: 6,
      maxActive: 2,
      minDist: 0,
      maxDist: 1500,
    });
    // Reset planned by killing and forcing re-eval near far cluster is hard;
    // assert initial spawn near origin (anchors 0..).
    assert.ok(rt.runMobs.length <= 2);
    mp.setOnline([0x100]);
    mp.setPlayerPos(0x100, [5000, 0, 0]);
    // Kill current to free slots; next should prefer far anchors
    for (const m of [...rt.runMobs]) {
      mp.dead.add(m.formId);
      manager.onActorDeath(m.formId, 1);
    }
    const newMobs = rt.runMobs.filter((m) => !m.dead);
    assert.ok(newMobs.length >= 1);
    // Anchors near 5000 → slots ~5 (spacing 1000)
    assert.ok(
      newMobs.some((m) => {
        const planned = rt.progressive!.planned.find((p) => p.formId === m.formId);
        return planned != null && planned.slot >= 3;
      }),
    );
  });

  it("void mob is recovered with new formId at safe pos", () => {
    const now = { value: 1_000_000 };
    const { rt, manager, mp, events } = setupProgressive({
      anchors: 8,
      maxActive: 2,
      minDist: 0,
      maxDist: 100000,
      now,
    });
    mp.setOnline([0x100]);
    mp.setPlayerPos(0x100, [0, 0, 0]);
    const victim = rt.runMobs[0]!;
    const oldId = victim.formId;
    // Drop into void
    mp.loc[oldId] = {
      cellOrWorldDesc: "b6be6:Skyrim.esm",
      pos: [100, 0, -50_000],
      rot: [0, 0, 0],
    };
    now.value += 50;
    manager.tick();
    assert.notEqual(victim.formId, oldId);
    assert.equal(victim.dead, false);
    assert.ok(mp.disabled.has(oldId));
    assert.ok(events.some((e) => e.event === "dungeon_mob_void_recovered"));
  });

  it("host missing nudges locationalData near player", () => {
    const now = { value: 1_000_000 };
    const { rt, manager, mp, events } = setupProgressive({
      anchors: 8,
      maxActive: 2,
      minDist: 0,
      maxDist: 100000,
      now,
    });
    const mob = rt.runMobs[0]!;
    const mobPos = mp.loc[mob.formId]?.pos || [0, 0, 0];
    mp.setOnline([0x100]);
    // Stand next to the mob so hostNearbyDistance applies.
    mp.setPlayerPos(0x100, [
      Number(mobPos[0]) + 100,
      Number(mobPos[1]),
      Number(mobPos[2]),
    ]);
    // Player nearby but mob NOT in actorNeighbors → stuck host
    mp.setActorNeighbors(0x100, []);
    now.value += 50;
    manager.tick(); // start missing timer
    now.value += 200;
    manager.tick(); // nudge
    assert.ok(
      events.some((e) => e.event === "dungeon_mob_host_reassign"),
      "expected host reassign nudge",
    );
    const loc = mp.loc[mob.formId];
    assert.ok(loc);
    assert.ok(Math.abs(loc.pos[0] - (Number(mobPos[0]) + 100 + 150)) < 1);
  });
});

describe("progressive config helpers", () => {
  it("defaults", () => {
    const c = defaultProgressiveSpawnConfig();
    assert.equal(c.maxActiveMobs, 6);
    assert.equal(c.minSpawnDistance, 800);
    assert.equal(c.maxSpawnDistance, 5000);
  });
});
