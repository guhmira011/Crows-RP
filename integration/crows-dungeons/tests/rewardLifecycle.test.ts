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
import type { DungeonConfig, SkyMpDungeonApi } from "../src/types";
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
    generatedAt: "2026-08-11T00:00:00Z",
    loadOrder: ["Skyrim.esm"],
    plugins: [{ name: "Skyrim.esm", size: 1, lastWriteTimeUtc: "2026-08-11T00:00:00Z" }],
    cells: [
      {
        cellFormDesc: "b6be6:Skyrim.esm",
        editorId: "EmbershardMine01",
        name: "Embershard Mine",
        interior: true,
        anchors,
      },
    ],
  });
}

function makePresets() {
  const p = new DungeonPresetRegistry();
  p.registerPreset({
    id: "tiny_test",
    groups: [{ templateId: "skeever", count: 2 }],
  });
  p.registerTemplate({
    templateId: "skeever",
    baseFormId: "0x00023AB7",
    baseFormDesc: "23ab7:Skyrim.esm",
  });
  return p;
}

function createMp(opts?: {
  inventories?: Record<number, { entries: Array<Record<string, unknown>> }>;
}): SkyMpDungeonApi & {
  inventories: Record<number, { entries: Array<Record<string, unknown>> }>;
  privateProps: Record<number, Record<string, unknown>>;
  placed: number[];
} {
  const ids: Record<string, number> = {
    "chest:skyrim.esm": 0xc001,
    "chest2:skyrim.esm": 0xc002,
    "b6be6:skyrim.esm": 0xb6be6,
    "a00:skyrim.esm": 0xa00,
    "a01:skyrim.esm": 0xa01,
    "a02:skyrim.esm": 0xa02,
    "a03:skyrim.esm": 0xa03,
  };
  let nextId = 0xf000;
  const inventories =
    opts?.inventories ??
    ({
      0xc001: { entries: [{ baseId: 1, count: 1, name: "VanillaBaseline" }] },
      0xc002: { entries: [{ baseId: 2, count: 1, name: "VanillaBaseline2" }] },
    } as Record<number, { entries: Array<Record<string, unknown>> }>);
  const privateProps: Record<number, Record<string, unknown>> = {};
  const placed: number[] = [];
  const disabled = new Set<number>();

  return {
    inventories,
    privateProps,
    placed,
    getIdFromDesc(desc: string) {
      const key = String(desc).toLowerCase();
      if (key in ids) return ids[key];
      throw new Error(`unknown desc ${desc}`);
    },
    place() {
      const id = nextId++;
      placed.push(id);
      return id;
    },
    get(formId, prop) {
      if (formId === 0 && prop === "onlinePlayers") return [];
      if (prop === "isDead") return false;
      if (prop === "isDisabled") return disabled.has(formId);
      if (prop === "inventory") return inventories[formId] ?? { entries: [] };
      if (prop === "worldOrCellDesc") return "b6be6:skyrim.esm";
      if (prop === "private.crowsDungeonReward") {
        return privateProps[formId]?.["private.crowsDungeonReward"];
      }
      return undefined;
    },
    set(formId, prop, value) {
      if (prop === "isDisabled" && value === true) disabled.add(formId);
      if (prop === "isDisabled" && value === false) disabled.delete(formId);
      if (prop === "inventory") {
        inventories[formId] = value as (typeof inventories)[number];
      }
      if (prop === "private.crowsDungeonReward") {
        if (!privateProps[formId]) privateProps[formId] = {};
        privateProps[formId]![prop] = value;
      }
      if (prop === "locationalData") {
        // ignore
      }
    },
  };
}

function baseConfig(): DungeonConfig {
  return {
    dungeonId: "embershard",
    enabled: true,
    mode: "preset",
    objective: { type: "CLEAR_ALL" },
    cell: "b6be6:Skyrim.esm",
    preset: "tiny_test",
    blockAllContainersInCell: true,
    actors: [],
    stashes: [
      { stashId: "main", reference: "chest:Skyrim.esm" },
      { stashId: "side", reference: "chest2:Skyrim.esm" },
    ],
    reset: { delaySeconds: 1, requireEmptyCell: false },
    lazySpawn: false,
  };
}

function setup() {
  const mp = createMp();
  const events: Array<Record<string, unknown>> = [];
  const manager = new GlobalDungeonManager({
    mp,
    catalog: makeCatalog(makeAnchors(4)),
    presets: makePresets(),
    rewardService: new DungeonRewardService(rewardBundle),
    clock: { now: () => 1_000_000 },
    log: (m) => {
      try {
        events.push(JSON.parse(m));
      } catch {
        /* ignore */
      }
    },
    difficulties: [
      {
        id: 3,
        name: "MEDIUM",
        weight: 1,
        rankDistribution: { "1": 1 },
        eliteRatio: 0,
      },
    ],
  });
  const rt = manager.registerDungeon(baseConfig());
  return { mp, manager, events, rt };
}

function killAll(manager: GlobalDungeonManager, rt: ReturnType<typeof setup>["rt"]) {
  for (const mob of [...rt.runMobs]) {
    if (!mob.dead) {
      manager.onActorDeath(mob.formId, 0);
    }
  }
}

describe("dungeon reward lifecycle", () => {
  it("28. ACTIVE does not have reward applied", () => {
    const { mp, rt } = setup();
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.rewardGeneratedGeneration, undefined);
    const inv = readInventory(mp.get, 0xc001);
    assert.equal(inv.entries[0]?.name, "VanillaBaseline");
  });

  it("29. penultimate mob does not generate reward", () => {
    const { manager, rt, events } = setup();
    const alive = rt.runMobs.filter((m) => !m.dead);
    assert.ok(alive.length >= 2);
    manager.onActorDeath(alive[0]!.formId, 0);
    assert.equal(rt.state, "ACTIVE");
    assert.equal(
      events.filter((e) => e.event === "dungeon_reward_generated").length,
      0,
    );
  });

  it("30. last mob generates reward", () => {
    const { manager, rt, events } = setup();
    killAll(manager, rt);
    assert.equal(rt.state, "CLEARED");
    assert.equal(rt.rewardGeneratedGeneration, rt.generation);
    assert.ok(
      events.some((e) => e.event === "dungeon_reward_generated"),
    );
  });

  it("31. reward applied before CLEARED (containers written while generating)", () => {
    const { manager, rt, mp, events } = setup();
    killAll(manager, rt);
    const idxReward = events.findIndex(
      (e) => e.event === "dungeon_reward_generated",
    );
    const idxCleared = events.findIndex((e) => e.event === "dungeon_cleared");
    assert.ok(idxReward >= 0 && idxCleared >= 0);
    assert.ok(idxReward < idxCleared);
    const inv = readInventory(mp.get, 0xc001);
    assert.ok(inv.entries.length > 0);
    // vanilla baseline replaced by reward
    assert.notEqual(inv.entries[0]?.name, "VanillaBaseline");
  });

  it("32. Activate after CLEARED does not regenerate", () => {
    const { manager, rt, events, mp } = setup();
    killAll(manager, rt);
    const before = JSON.stringify(readInventory(mp.get, 0xc001));
    const generated = events.filter(
      (e) => e.event === "dungeon_reward_generated",
    ).length;
    // simulate reopen — clearDungeon path not called again
    assert.equal(rt.state, "CLEARED");
    assert.equal(manager.getLootAccess().canActivateContainer(0xc001, 1), true);
    assert.equal(
      events.filter((e) => e.event === "dungeon_reward_generated").length,
      generated,
    );
    assert.equal(JSON.stringify(readInventory(mp.get, 0xc001)), before);
  });

  it("33. TakeItem does not regenerate", () => {
    const { manager, rt, events, mp } = setup();
    killAll(manager, rt);
    const n = events.filter((e) => e.event === "dungeon_reward_generated").length;
    mp.inventories[0xc001] = { entries: [{ baseId: 0xf, count: 1 }] };
    assert.equal(manager.getLootAccess().canTakeFromContainer(0xc001, 1), true);
    assert.equal(
      events.filter((e) => e.event === "dungeon_reward_generated").length,
      n,
    );
    assert.equal(rt.rewardGeneratedGeneration, rt.generation);
  });

  it("34. reconnect does not regenerate (idempotent flag)", () => {
    const { manager, rt, events } = setup();
    killAll(manager, rt);
    const n = events.filter((e) => e.event === "dungeon_reward_generated").length;
    // Force a second clear attempt via internal path — state already CLEARED
    (manager as unknown as { clearDungeon: (r: typeof rt) => void }).clearDungeon(
      rt,
    );
    assert.equal(
      events.filter((e) => e.event === "dungeon_reward_generated").length,
      n,
    );
  });

  it("35. duplicate death does not regenerate", () => {
    const { manager, rt, events } = setup();
    const first = rt.runMobs[0]!;
    manager.onActorDeath(first.formId, 0);
    manager.onActorDeath(first.formId, 0);
    killAll(manager, rt);
    assert.equal(
      events.filter((e) => e.event === "dungeon_reward_generated").length,
      1,
    );
  });

  it("36. new generation allows new reward", () => {
    let now = 1_000_000;
    const mp = createMp();
    const events: Array<Record<string, unknown>> = [];
    const manager = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(4)),
      presets: makePresets(),
      rewardService: new DungeonRewardService(rewardBundle),
      clock: { now: () => now },
      log: (m) => {
        try {
          events.push(JSON.parse(m));
        } catch {
          /* ignore */
        }
      },
    });
    const rt = manager.registerDungeon(baseConfig());
    killAll(manager, rt);
    assert.equal(rt.state, "CLEARED");
    const gen1 = rt.generation;
    const seed1 = rt.rewardSeed;
    now += 5000;
    manager.tick();
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.generation, gen1 + 1);
    assert.equal(rt.rewardGeneratedGeneration, undefined);
    killAll(manager, rt);
    assert.equal(rt.rewardGeneratedGeneration, rt.generation);
    assert.ok(
      events.filter((e) => e.event === "dungeon_reward_generated").length >= 2,
    );
    assert.notEqual(rt.rewardSeed, seed1);
  });

  it("37. reset removes previous reward (baseline restored)", () => {
    let now = 1_000_000;
    const mp = createMp();
    const manager = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(4)),
      presets: makePresets(),
      rewardService: new DungeonRewardService(rewardBundle),
      clock: { now: () => now },
      log: () => undefined,
    });
    const rt = manager.registerDungeon(baseConfig());
    // baseline captured at register for stashes
    killAll(manager, rt);
    const rewarded = readInventory(mp.get, 0xc001);
    assert.ok(rewarded.entries.length > 0);
    assert.notEqual(rewarded.entries[0]?.name, "VanillaBaseline");
    now += 5000;
    manager.tick();
    assert.equal(rt.state, "ACTIVE");
    const restored = readInventory(mp.get, 0xc001);
    assert.equal(restored.entries[0]?.name, "VanillaBaseline");
  });

  it("38. baseline restored exactly", () => {
    let now = 1_000_000;
    const mp = createMp();
    const manager = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(4)),
      presets: makePresets(),
      rewardService: new DungeonRewardService(rewardBundle),
      clock: { now: () => now },
      log: () => undefined,
    });
    const rt = manager.registerDungeon(baseConfig());
    const baseline = JSON.stringify(readInventory(mp.get, 0xc002));
    killAll(manager, rt);
    now += 5000;
    manager.tick();
    assert.equal(JSON.stringify(readInventory(mp.get, 0xc002)), baseline);
  });

  it("39. reward failure keeps containers blocked", () => {
    const mp = createMp();
    const events: Array<Record<string, unknown>> = [];
    const badService = {
      generateRewards() {
        throw new Error("boom");
      },
    } as unknown as DungeonRewardService;
    const manager = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(4)),
      presets: makePresets(),
      rewardService: badService,
      clock: { now: () => 1_000_000 },
      log: (m) => {
        try {
          events.push(JSON.parse(m));
        } catch {
          /* ignore */
        }
      },
    });
    const rt = manager.registerDungeon(baseConfig());
    killAll(manager, rt);
    assert.equal(rt.state, "INVALID");
    assert.equal(rt.invalidReason, "reward_generation_failed");
    assert.equal(manager.getLootAccess().canActivateContainer(0xc001, 1), false);
    assert.ok(events.some((e) => e.event === "dungeon_reward_failed"));
  });

  it("39b. zero reward containers at CLEAR → stay locked awaiting discovery", () => {
    const mp = createMp();
    const events: Array<Record<string, unknown>> = [];
    const manager = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(4)),
      presets: makePresets(),
      rewardService: new DungeonRewardService(rewardBundle),
      clock: { now: () => 1_000_000 },
      log: (m) => {
        try {
          events.push(JSON.parse(m));
        } catch {
          /* ignore */
        }
      },
    });
    const rt = manager.registerDungeon({
      ...baseConfig(),
      stashes: [],
    });
    killAll(manager, rt);
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.awaitingRewardContainers, true);
    assert.equal(manager.getLootAccess().canActivateContainer(0xb001, 1), false);
    assert.ok(events.some((e) => e.event === "dungeon_reward_no_containers"));
    assert.ok(events.some((e) => e.event === "dungeon_reward_waiting_containers"));
    assert.equal(
      events.filter((e) => e.event === "dungeon_reward_generated").length,
      0,
    );
  });

  it("39b2. Activate after awaiting → generate rewards + CLEARED", () => {
    const mp = createMp();
    const barrelId = 0xb001;
    mp.inventories[barrelId] = {
      entries: [{ baseId: 99, count: 1, name: "VanillaBarrel" }],
    };
    const manager = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(4)),
      presets: makePresets(),
      rewardService: new DungeonRewardService(rewardBundle),
      clock: { now: () => 1_000_000 },
      log: () => undefined,
    });
    const rt = manager.registerDungeon({
      ...baseConfig(),
      stashes: [],
    });
    killAll(manager, rt);
    assert.equal(rt.awaitingRewardContainers, true);

    const ok = manager
      .getLootAccess()
      .observeContainer(barrelId, "b6be6:skyrim.esm", "CONT");
    assert.equal(ok, true);
    assert.equal(rt.state, "CLEARED");
    assert.equal(rt.awaitingRewardContainers, false);
    assert.equal(rt.rewardGeneratedGeneration, rt.generation);
    assert.equal(manager.getLootAccess().canActivateContainer(barrelId, 1), true);
    const inv = readInventory(mp.get, barrelId);
    assert.notEqual(inv.entries[0]?.name, "VanillaBarrel");
  });

  it("39c. spatial neighbors discover CONT during ACTIVE without Activate", () => {
    const mp = createMp();
    const playerId = 0x100;
    const barrelId = 0xb001;
    const dummyActor = 0x200;
    mp.inventories[barrelId] = {
      entries: [{ baseId: 99, count: 1, name: "VanillaBarrel" }],
    };
    const origGet = mp.get!;
    mp.get = (formId, prop) => {
      if (formId === 0 && prop === "onlinePlayers") return [playerId];
      if (formId === playerId && prop === "worldOrCellDesc") {
        return "b6be6:skyrim.esm";
      }
      // actorNeighbors = actors only (must NOT be used for CONT discovery)
      if (formId === playerId && prop === "actorNeighbors") {
        return [dummyActor];
      }
      if (formId === playerId && prop === "neighbors") {
        return [barrelId, dummyActor];
      }
      if (formId === barrelId && prop === "type") return "MpObjectReference";
      if (formId === barrelId && prop === "worldOrCellDesc") {
        return "b6be6:skyrim.esm";
      }
      if (formId === barrelId && prop === "inventory") {
        return mp.inventories[barrelId];
      }
      return origGet(formId, prop);
    };
    mp.lookupEspmRecordById = (id: number) => {
      if (id === barrelId) return { record: { type: "CONT" } };
      return { record: { type: "NPC_" } };
    };

    const events: Array<Record<string, unknown>> = [];
    const manager = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(4)),
      presets: makePresets(),
      rewardService: new DungeonRewardService(rewardBundle),
      clock: { now: () => 1_000_000 },
      log: (m) => {
        try {
          events.push(JSON.parse(m));
        } catch {
          /* ignore */
        }
      },
    });
    const rt = manager.registerDungeon({
      ...baseConfig(),
      stashes: [],
    });
    assert.equal(rt.state, "ACTIVE");
    assert.equal(manager.getLootAccess().listCellContainerIds(rt.dungeonId).length, 0);

    manager.tick();
    assert.ok(
      manager.getLootAccess().listCellContainerIds(rt.dungeonId).includes(barrelId),
    );
    assert.equal(manager.baselines.get(barrelId)?.status, "OK");
    assert.ok(
      events.some((e) => e.event === "dungeon_container_spatial_discovered"),
    );

    killAll(manager, rt);
    assert.equal(rt.state, "CLEARED");
    assert.equal(rt.rewardGeneratedGeneration, rt.generation);
    const inv = readInventory(mp.get, barrelId);
    assert.notEqual(inv.entries[0]?.name, "VanillaBarrel");
  });

  it("39d. actorNeighbors-only must NOT discover CONT", () => {
    const mp = createMp();
    const playerId = 0x100;
    const barrelId = 0xb001;
    mp.inventories[barrelId] = {
      entries: [{ baseId: 99, count: 1, name: "VanillaBarrel" }],
    };
    const origGet = mp.get!;
    mp.get = (formId, prop) => {
      if (formId === 0 && prop === "onlinePlayers") return [playerId];
      if (formId === playerId && prop === "worldOrCellDesc") {
        return "b6be6:skyrim.esm";
      }
      if (formId === playerId && prop === "actorNeighbors") {
        return [barrelId]; // wrongly includes CONT — discovery must ignore this prop
      }
      if (formId === playerId && prop === "neighbors") {
        return []; // no streamed object refs
      }
      if (formId === barrelId && prop === "type") return "MpObjectReference";
      if (formId === barrelId && prop === "worldOrCellDesc") {
        return "b6be6:skyrim.esm";
      }
      return origGet(formId, prop);
    };
    mp.lookupEspmRecordById = (id: number) => {
      if (id === barrelId) return { record: { type: "CONT" } };
      return { record: { type: "NPC_" } };
    };

    const manager = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(4)),
      presets: makePresets(),
      rewardService: new DungeonRewardService(rewardBundle),
      clock: { now: () => 1_000_000 },
      log: () => undefined,
    });
    const rt = manager.registerDungeon({
      ...baseConfig(),
      stashes: [],
    });
    manager.tick();
    assert.equal(
      manager.getLootAccess().listCellContainerIds(rt.dungeonId).length,
      0,
    );
  });

  it("40. legacy continues when rewardService is null", () => {
    const mp = createMp();
    const manager = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(4)),
      presets: makePresets(),
      rewardService: null,
      clock: { now: () => 1_000_000 },
      log: () => undefined,
    });
    const rt = manager.registerDungeon(baseConfig());
    killAll(manager, rt);
    assert.equal(rt.state, "CLEARED");
    assert.equal(rt.rewardGeneratedGeneration, undefined);
    // vanilla baseline untouched
    assert.equal(readInventory(mp.get, 0xc001).entries[0]?.name, "VanillaBaseline");
  });
});
