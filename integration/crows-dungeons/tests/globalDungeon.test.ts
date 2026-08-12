import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  GlobalDungeonManager,
  tryResetVanillaActor,
} from "../src/GlobalDungeonManager";
import type { DungeonConfig, SkyMpDungeonApi } from "../src/types";

function createFakeMp(opts?: {
  ids?: Record<string, number>;
  dead?: Set<number>;
  inventories?: Record<number, { entries: Array<Record<string, unknown>> }>;
  playerCells?: Map<number, string>;
}): SkyMpDungeonApi & {
  dead: Set<number>;
  inventories: Record<number, { entries: Array<Record<string, unknown>> }>;
  playerCells: Map<number, string>;
} {
  const ids = opts?.ids ?? {
    "aaa:skyrim.esm": 0xaaa,
    "bbb:skyrim.esm": 0xbbb,
    "chest:skyrim.esm": 0xc001,
    "dungeoncell:skyrim.esm": 0xce11,
  };
  const dead = opts?.dead ?? new Set<number>();
  const inventories = opts?.inventories ?? {
    [0xc001]: {
      entries: [
        { baseId: 0xf, count: 10, name: "Gold" },
        { baseId: 0x3ad74, count: 1, health: 1.0 },
      ],
    },
    [0xb001]: {
      entries: [{ baseId: 0x12, count: 2, name: "Potion" }],
    },
  };
  const playerCells = opts?.playerCells ?? new Map<number, string>();

  return {
    dead,
    inventories,
    playerCells,
    getIdFromDesc(desc: string) {
      const key = String(desc).toLowerCase();
      if (key in ids) return ids[key];
      throw new Error(`unknown desc ${desc}`);
    },
    get(formId: number, prop: string) {
      if (formId === 0 && prop === "onlinePlayers") {
        return [...playerCells.keys()];
      }
      if (prop === "isDead") return dead.has(formId);
      if (prop === "inventory") return inventories[formId] ?? { entries: [] };
      if (prop === "worldOrCellDesc") {
        if (playerCells.has(formId)) return playerCells.get(formId);
        // containers in dungeon cell
        if (formId === 0xc001 || formId === 0xb001) {
          return "dungeoncell:skyrim.esm";
        }
        return "other:skyrim.esm";
      }
      return undefined;
    },
    set(formId: number, prop: string, value: unknown) {
      if (prop === "inventory") {
        inventories[formId] = value as {
          entries: Array<Record<string, unknown>>;
        };
      }
      if (prop === "isDead") {
        if (value === false) dead.delete(formId);
        else dead.add(formId);
      }
    },
  };
}

function baseConfig(overrides?: Partial<DungeonConfig>): DungeonConfig {
  return {
    dungeonId: "test_dungeon_01",
    enabled: true,
    objective: { type: "CLEAR_ALL" },
    cell: "dungeoncell:skyrim.esm",
    blockAllContainersInCell: true,
    holdNativeRespawn: true,
    reset: { delaySeconds: 5, requireEmptyCell: true },
    actors: [
      { id: "a1", reference: "aaa:skyrim.esm", required: true },
      { id: "a2", reference: "bbb:skyrim.esm", required: true },
    ],
    stashes: [{ stashId: "reward", reference: "chest:skyrim.esm", required: true }],
    ...overrides,
  };
}

describe("GlobalDungeonManager lifecycle", () => {
  it("starts ACTIVE with generation 1", () => {
    const mp = createFakeMp();
    const mgr = new GlobalDungeonManager({
      mp,
      clock: { now: () => 1000 },
      log: () => {},
    });
    const rt = mgr.registerDungeon(baseConfig());
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.generation, 1);
  });

  it("fail-closed required actors", () => {
    const mp = createFakeMp();
    const mgr = new GlobalDungeonManager({ mp, log: () => {} });
    const rt = mgr.registerDungeon(
      baseConfig({
        actors: [
          { id: "a1", reference: "aaa:skyrim.esm", required: true },
          { id: "bad", reference: "REPLACE_WITH_ACHR", required: true },
        ],
      }),
    );
    assert.equal(rt.state, "INVALID");
  });

  it("cell CONT locked in ACTIVE; allowed in CLEARED", () => {
    const mp = createFakeMp();
    const mgr = new GlobalDungeonManager({ mp, log: () => {} });
    mgr.registerDungeon(baseConfig({ stashes: [] }));
    const access = mgr.getLootAccess();
    const cell = "dungeoncell:skyrim.esm";

    assert.equal(access.observeContainer(0xb001, cell, "CONT"), true);
    assert.equal(access.observeContainer(0x460a8, cell, "DOOR"), false);
    assert.equal(access.canActivateContainer(0xb001, 1, cell), false);

    mgr.onActorDeath(0xaaa);
    mgr.onActorDeath(0xbbb);
    assert.equal(access.canActivateContainer(0xb001, 1, cell), true);
    // Unrelated CONT outside dungeon cell
    assert.equal(
      access.isDungeonContainer(0x9999, "other:skyrim.esm"),
      false,
    );
    assert.equal(
      access.canActivateContainer(0x9999, 1, "other:skyrim.esm"),
      false,
    );
  });

  it("DOOR in dungeon cell is not treated as container", () => {
    const mp = createFakeMp();
    const mgr = new GlobalDungeonManager({ mp, log: () => {} });
    mgr.registerDungeon(baseConfig({ stashes: [] }));
    const access = mgr.getLootAccess();
    const cell = "dungeoncell:skyrim.esm";
    assert.equal(access.observeContainer(0x460a8, cell, "DOOR"), false);
    assert.equal(access.isDungeonContainer(0x460a8, cell), false);
  });

  it("outside cell remains unprotected", () => {
    const mp = createFakeMp();
    const mgr = new GlobalDungeonManager({ mp, log: () => {} });
    mgr.registerDungeon(baseConfig({ stashes: [] }));
    const access = mgr.getLootAccess();
    assert.equal(
      access.isDungeonContainer(0x9999, "other:skyrim.esm"),
      false,
    );
  });

  it("CLEAR once; hold respawn flag during CLEARED", () => {
    const mp = createFakeMp();
    const mgr = new GlobalDungeonManager({
      mp,
      clock: { now: () => 1000 },
      log: () => {},
    });
    mgr.registerDungeon(baseConfig());
    assert.equal(mgr.shouldHoldNativeRespawn(0xaaa), true);
    mgr.onActorDeath(0xaaa);
    mgr.onActorDeath(0xbbb);
    const rt = mgr.getRuntime("test_dungeon_01")!;
    assert.equal(rt.state, "CLEARED");
    assert.equal(mgr.shouldHoldNativeRespawn(0xaaa), true);
    mgr.onActorDeath(0xbbb);
    assert.equal(rt.state, "CLEARED");
  });

  it("does not reset while players in cell", () => {
    let now = 1000;
    const mp = createFakeMp({
      playerCells: new Map([[0x100, "dungeoncell:skyrim.esm"]]),
    });
    const mgr = new GlobalDungeonManager({
      mp,
      clock: { now: () => now },
      log: () => {},
    });
    mgr.registerDungeon(baseConfig());
    mgr.onActorDeath(0xaaa);
    mgr.onActorDeath(0xbbb);
    now = 1000 + 5000;
    mgr.tick();
    assert.equal(mgr.getRuntime("test_dungeon_01")!.state, "CLEARED");
  });

  it("reset when empty: loot restored, mobs revived, generation++", () => {
    let now = 1000;
    const mp = createFakeMp();
    const mgr = new GlobalDungeonManager({
      mp,
      clock: { now: () => now },
      log: () => {},
    });
    mgr.registerDungeon(baseConfig());
    // discover cell barrel during ACTIVE
    mgr.getLootAccess().observeContainer(0xb001, "dungeoncell:skyrim.esm", "CONT");

    mgr.onActorDeath(0xaaa);
    mgr.onActorDeath(0xbbb);
    mp.dead.add(0xaaa);
    mp.dead.add(0xbbb);

    // loot
    mp.inventories[0xc001] = { entries: [{ baseId: 0xf, count: 1 }] };
    mp.inventories[0xb001] = { entries: [] };

    now = 1000 + 5000;
    mgr.tick();

    const rt = mgr.getRuntime("test_dungeon_01")!;
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.generation, 2);
    assert.equal(mp.inventories[0xc001].entries.length, 2);
    assert.equal(mp.inventories[0xc001].entries[0].name, "Gold");
    assert.equal(mp.inventories[0xb001].entries[0].name, "Potion");
    assert.equal(mp.dead.has(0xaaa), false);
    assert.equal(mgr.getLootAccess().canActivateStash(0xc001, 1), false);
  });

  it("CLEARED discovery without baseline → UNKNOWN, not overwritten", () => {
    let now = 1000;
    const mp = createFakeMp();
    const mgr = new GlobalDungeonManager({
      mp,
      clock: { now: () => now },
      log: () => {},
    });
    mgr.registerDungeon(baseConfig({ stashes: [] }));
    mgr.onActorDeath(0xaaa);
    mgr.onActorDeath(0xbbb);
    // empty loot then discover
    mp.inventories[0xb001] = { entries: [] };
    mgr.getLootAccess().observeContainer(0xb001, "dungeoncell:skyrim.esm", "CONT");
    const rec = mgr.baselines.get(0xb001);
    assert.equal(rec?.status, "UNKNOWN");
  });

  it("tryResetVanillaActor sets isDead false", () => {
    const mp = createFakeMp();
    mp.dead.add(0xaaa);
    const r = tryResetVanillaActor(mp, 0xaaa);
    assert.equal(r.ok, true);
    assert.equal(mp.dead.has(0xaaa), false);
  });

  it("reset idempotent (second begin ignored via state)", () => {
    let now = 1000;
    const mp = createFakeMp();
    const mgr = new GlobalDungeonManager({
      mp,
      clock: { now: () => now },
      log: () => {},
    });
    mgr.registerDungeon(baseConfig());
    mgr.onActorDeath(0xaaa);
    mgr.onActorDeath(0xbbb);
    mp.dead.add(0xaaa);
    mp.dead.add(0xbbb);
    now = 7000;
    mgr.tick();
    const gen = mgr.getRuntime("test_dungeon_01")!.generation;
    mgr.tick();
    assert.equal(mgr.getRuntime("test_dungeon_01")!.generation, gen);
  });
});
