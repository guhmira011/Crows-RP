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
import { readInventory } from "../src/inventoryClone";

const PKG_ROOT = path.join(__dirname, "..", "..");
const rewardBundle = loadRewardConfigBundle(defaultRewardsDir(PKG_ROOT));

function makeAnchors(n: number): CatalogAnchor[] {
  const out: CatalogAnchor[] = [];
  for (let i = 0; i < n; i++) {
    const hex = (0xa00 + i).toString(16);
    out.push({
      referenceFormDesc: `${hex}:Skyrim.esm`,
      baseFormDesc: `23ab7:Skyrim.esm`,
      position: { x: i * 10, y: 0, z: 0 },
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

function createMp(): SkyMpDungeonApi & {
  disabled: Set<number>;
  placed: number[];
  dead: Set<number>;
  inventories: Record<number, { entries: Array<Record<string, unknown>> }>;
} {
  const ids: Record<string, number> = {
    "chest:skyrim.esm": 0xc001,
    "b6be6:skyrim.esm": 0xb6be6,
  };
  for (let i = 0; i < 40; i++) {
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

  return {
    disabled,
    placed,
    inventories,
    dead,
    getIdFromDesc(desc: string) {
      const key = String(desc).toLowerCase();
      if (key in ids) return ids[key]!;
      throw new Error(`unknown desc ${desc}`);
    },
    place() {
      const id = nextId++;
      placed.push(id);
      return id;
    },
    getUserByActor() {
      return 1;
    },
    get(formId, prop) {
      if (formId === 0 && prop === "onlinePlayers") return [];
      if (prop === "isDead") return dead.has(formId);
      if (prop === "isDisabled") return disabled.has(formId);
      if (prop === "inventory") return inventories[formId] ?? { entries: [] };
      if (prop === "worldOrCellDesc") return "b6be6:skyrim.esm";
      if (prop === "private.crowsDungeonReward") {
        return privateProps[formId]?.["private.crowsDungeonReward"];
      }
      return undefined;
    },
    set(formId, prop, value) {
      if (prop === "isDisabled" && value === true) disabled.add(Number(formId));
      if (prop === "isDead" && value === true) dead.add(Number(formId));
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

function setupFillAll(opts: {
  anchors: number;
  now?: { value: number };
  highMobCountWarning?: number;
}) {
  const now = opts.now ?? { value: 1_000_000 };
  const mp = createMp();
  const events: Array<Record<string, unknown>> = [];
  const xpCalls: unknown[] = [];
  const manager = new GlobalDungeonManager({
    mp,
    catalog: makeCatalog(makeAnchors(opts.anchors)),
    presets: makePresets(),
    difficulties: hardDiff,
    highMobCountWarning: opts.highMobCountWarning ?? 20,
    random: new SeededRandom(1),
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
    dungeonId: "fill_cave",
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
  };
  const rt = manager.registerDungeon(config);
  return { mp, manager, events, rt, now, xpCalls };
}

function killAllAlive(
  manager: GlobalDungeonManager,
  rt: ReturnType<typeof setupFillAll>["rt"],
) {
  for (const m of [...rt.runMobs]) {
    if (!m.dead) manager.onActorDeath(m.formId, 0xff000001);
  }
}

describe("fill-all lifecycle (no waves)", () => {
  it("first / penultimate mob dead → stays ACTIVE", () => {
    const { manager, rt, events } = setupFillAll({ anchors: 4 });
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.runMobs.length, 4);
    assert.equal(rt.runPlan?.totalMobs, 4);
    assert.ok(events.some((e) => e.event === "dungeon_mobs_spawned"));
    assert.equal(
      events.filter((e) => String(e.event).startsWith("dungeon_wave_")).length,
      0,
    );

    manager.onActorDeath(rt.runMobs[0]!.formId, 0xff000001);
    assert.equal(rt.state, "ACTIVE");

    for (const m of rt.runMobs.slice(0, -1)) {
      if (!m.dead) manager.onActorDeath(m.formId, 0xff000001);
    }
    assert.equal(rt.state, "ACTIVE");
    assert.equal(
      events.filter((e) => e.event === "dungeon_reward_generated").length,
      0,
    );
    assert.equal(manager.getLootAccess().canActivateStash(0xc001, 1), false);
  });

  it("last mob → reward then CLEARED", () => {
    const { manager, rt, events, mp } = setupFillAll({ anchors: 4 });
    killAllAlive(manager, rt);

    const rewardIdx = events.findIndex(
      (e) => e.event === "dungeon_reward_generated",
    );
    const clearedIdx = events.findIndex((e) => e.event === "dungeon_cleared");
    assert.ok(rewardIdx >= 0);
    assert.ok(clearedIdx >= 0);
    assert.ok(rewardIdx < clearedIdx, "reward before CLEARED");
    assert.equal(rt.state, "CLEARED");
    assert.equal(manager.getLootAccess().canActivateStash(0xc001, 1), true);
    const inv = readInventory(mp.get, 0xc001);
    assert.notEqual(inv.entries[0]?.name, "VanillaBaseline");
  });

  it("missed onDeath is reconciled via isDead poll on tick", () => {
    const { manager, rt, events, mp } = setupFillAll({ anchors: 4 });
    const last = rt.runMobs[rt.runMobs.length - 1]!;
    for (const m of rt.runMobs.slice(0, -1)) {
      manager.onActorDeath(m.formId, 0xff000001);
    }
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.aliveFormIds.length, 1);

    // World says dead, but onDeath never fired.
    mp.dead.add(last.formId);
    manager.tick();

    assert.ok(events.some((e) => e.event === "dungeon_death_reconciled"));
    assert.equal(rt.state, "CLEARED");
    assert.equal(manager.getLootAccess().canActivateStash(0xc001, 1), true);
  });

  it("no wave state / timer fields", () => {
    const { rt, manager, now } = setupFillAll({ anchors: 4 });
    assert.equal((rt as { wavePlan?: unknown }).wavePlan, undefined);
    assert.equal((rt as { waveState?: unknown }).waveState, undefined);
    assert.equal((rt as { waveDueAt?: unknown }).waveDueAt, undefined);
    assert.equal((rt as { currentWaveIndex?: unknown }).currentWaveIndex, undefined);

    manager.onActorDeath(rt.runMobs[0]!.formId, 0xff000001);
    now.value += 10_000;
    manager.tick();
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.runMobs.filter((m) => !m.dead).length, 3);
  });

  it("XP once per mob; duplicate death idempotent", () => {
    const { manager, rt, xpCalls } = setupFillAll({ anchors: 4 });
    const first = rt.runMobs[0]!;
    manager.onActorDeath(first.formId, 0xff000001);
    manager.onActorDeath(first.formId, 0xff000001);
    manager.onActorDeath(first.formId, 0xff000001);
    assert.equal(xpCalls.length, 1);
    assert.equal(rt.state, "ACTIVE");

    killAllAlive(manager, rt);
    assert.equal(xpCalls.length, 4);
    assert.equal(rt.state, "CLEARED");
  });

  it("reset cleans all mobs", () => {
    const { manager, rt, now, mp } = setupFillAll({ anchors: 4 });
    const allIds = rt.runMobs.map((m) => m.formId);
    killAllAlive(manager, rt);
    assert.equal(rt.state, "CLEARED");
    now.value += 2000;
    manager.tick();
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.generation, 2);
    assert.equal(rt.runMobs.length, 4);
    for (const id of allIds) {
      assert.ok(mp.disabled.has(id));
      assert.equal(manager.mobRegistry.get(id), undefined);
    }
  });

  it("30 anchors high-mob warning does not block", () => {
    const { rt, events } = setupFillAll({
      anchors: 30,
      highMobCountWarning: 20,
    });
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.runMobs.length, 30);
    assert.equal(rt.runPlan?.totalMobs, 30);
    assert.ok(events.some((e) => e.event === "dungeon_high_mob_count"));
    assert.ok(events.some((e) => e.event === "dungeon_mobs_spawned"));
  });

  it("partial spawn → INVALID", () => {
    const mp = createMp();
    let places = 0;
    mp.place = () => {
      places += 1;
      if (places === 2) throw new Error("boom");
      const id = 0xf000 + places;
      mp.placed.push(id);
      return id;
    };
    const manager = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(4)),
      presets: makePresets(),
      difficulties: hardDiff,
      rewardService: null,
      log: () => undefined,
      clock: { now: () => 1 },
    });
    const rt = manager.registerDungeon({
      dungeonId: "fail_fill",
      enabled: true,
      mode: "preset",
      objective: { type: "CLEAR_ALL" },
      cell: "b6be6:Skyrim.esm",
      preset: "hard_pack",
      fillAllAnchors: true,
      actors: [],
      stashes: [{ stashId: "main", reference: "chest:Skyrim.esm" }],
      reset: { delaySeconds: 1, requireEmptyCell: false },
    });
    assert.equal(rt.state, "INVALID");
    assert.match(String(rt.invalidReason), /spawn_failed/);
  });

  it("old generation death ignored after reset", () => {
    const { manager, rt, now } = setupFillAll({ anchors: 4 });
    killAllAlive(manager, rt);
    assert.equal(rt.state, "CLEARED");
    const oldIds = rt.runMobs.map((m) => m.formId);
    now.value += 2000;
    manager.tick();
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.generation, 2);
    for (const id of oldIds) {
      manager.onActorDeath(id, 0xff000001);
    }
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.generation, 2);
  });
});
