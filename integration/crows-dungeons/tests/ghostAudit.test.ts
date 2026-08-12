import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DungeonCatalog } from "../src/DungeonCatalog";
import { GlobalDungeonManager } from "../src/GlobalDungeonManager";
import { DungeonPresetRegistry } from "../src/DungeonPresetRegistry";
import type { CatalogAnchor } from "../src/catalogTypes";
import type { DifficultyDef } from "../src/RandomPresetSelector";
import type { DungeonConfig, SkyMpDungeonApi } from "../src/types";
import { SeededRandom } from "../src/rng";

function makeAnchors(n: number): CatalogAnchor[] {
  const out: CatalogAnchor[] = [];
  for (let i = 0; i < n; i++) {
    out.push({
      referenceFormDesc: `${(0xa00 + i).toString(16)}:Skyrim.esm`,
      baseFormDesc: "23ab7:Skyrim.esm",
      position: { x: i * 10, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
    });
  }
  return out;
}

const DIFF: DifficultyDef[] = [
  {
    id: 3,
    name: "MEDIUM",
    weight: 100,
    rankDistribution: { "3": 1 },
    eliteRatio: 0,
  },
];

describe("dungeon ghost actor audit", () => {
  it("disables vanilla ACHR ghosts that are not runMobs; keeps expected mobs", () => {
    const ids: Record<string, number> = {
      "b6be6:skyrim.esm": 0xb6be6,
      "a00:skyrim.esm": 0xa00,
      "a01:skyrim.esm": 0xa01,
      "a02:skyrim.esm": 0xa02,
      "a03:skyrim.esm": 0xa03,
      // Extra vanilla dwarven-spider-like ACHR not in spawn plan slice but in neighbors
      "deadbeef:skyrim.esm": 0xdeadbeef,
    };
    const disabled = new Set<number>();
    const playerId = 0xff000001;
    const ghostVanilla = 0xdeadbeef;
    let placed: number[] = [];
    let nextId = 0xf100;

    const mp: SkyMpDungeonApi & { disabled: Set<number> } = {
      disabled,
      getIdFromDesc(desc) {
        const k = String(desc).toLowerCase();
        if (k in ids) return ids[k]!;
        throw new Error(`unknown ${desc}`);
      },
      getDescFromId(formId) {
        for (const [k, v] of Object.entries(ids)) {
          if (v === formId) return k;
        }
        return `formid:${formId.toString(16)}`;
      },
      place() {
        const id = nextId++;
        placed.push(id);
        return id;
      },
      get(formId, prop) {
        if (formId === 0 && prop === "onlinePlayers") return [playerId];
        if (prop === "worldOrCellDesc") return "b6be6:skyrim.esm";
        if (prop === "actorNeighbors") {
          // player sees: placed mobs + vanilla ghost
          return [...placed, ghostVanilla];
        }
        if (prop === "type") {
          if (formId === ghostVanilla) return "MpActor";
          if (placed.includes(formId)) return "MpActor";
          if (formId === playerId) return "MpActor";
          return "MpObjectReference";
        }
        if (prop === "isDead") return false;
        if (prop === "isDisabled") return disabled.has(formId);
        return undefined;
      },
      set(formId, prop, value) {
        if (prop === "isDisabled" && value === true) disabled.add(Number(formId));
        if (prop === "isDisabled" && value === false) disabled.delete(Number(formId));
      },
      lookupEspmRecordById(id) {
        if (id === ghostVanilla) return { record: { type: "ACHR" } };
        return { record: { type: "NPC_" } };
      },
    };

    const presets = new DungeonPresetRegistry();
    presets.registerPreset({
      id: "pack",
      theme: "test",
      weight: 100,
      minAnchors: 2,
      maximumDifficulty: 5,
      pools: { "3": [{ templateId: "skeever", weight: 100 }] },
    });
    presets.registerTemplate({
      templateId: "skeever",
      baseFormId: "0x00023AB7",
      baseFormDesc: "23ab7:Skyrim.esm",
    });

    const events: Array<Record<string, unknown>> = [];
    const mgr = new GlobalDungeonManager({
      mp,
      catalog: new DungeonCatalog({
        version: 1,
        generatedAt: "t",
        loadOrder: ["Skyrim.esm"],
        plugins: [{ name: "Skyrim.esm", size: 1, lastWriteTimeUtc: "t" }],
        cells: [
          {
            cellFormDesc: "b6be6:Skyrim.esm",
            editorId: "EmbershardMine01",
            interior: true,
            anchors: makeAnchors(4),
          },
        ],
      }),
      presets,
      difficulties: DIFF,
      random: new SeededRandom(1),
      rewardService: null,
      clock: { now: () => 1_000_000 },
      log: (m) => {
        try {
          events.push(JSON.parse(m));
        } catch {
          /* ignore */
        }
      },
    });

    const cfg: DungeonConfig = {
      dungeonId: "ghost_cave",
      enabled: true,
      mode: "preset",
      objective: { type: "CLEAR_ALL" },
      cell: "b6be6:Skyrim.esm",
      preset: "pack",
      actors: [],
      stashes: [],
      reset: { delaySeconds: 1, requireEmptyCell: false },
      lazySpawn: false,
    };
    const rt = mgr.registerDungeon(cfg);
    assert.equal(rt.state, "ACTIVE");
    assert.ok(rt.runMobs.length >= 2);
    const expected = new Set(rt.runMobs.map((m) => m.formId));

    // Audit runs on spawn; ghost should be disabled, expected mobs not.
    assert.ok(
      disabled.has(ghostVanilla),
      "vanilla ghost ACHR must be isDisabled",
    );
    for (const id of expected) {
      assert.equal(
        disabled.has(id),
        false,
        `expected runMob ${id} must NOT be disabled`,
      );
    }
    assert.ok(events.some((e) => e.event === "dungeon_ghost_suppressed"));
    assert.ok(events.some((e) => e.event === "dungeon_actor_audit"));

    // Tick reinforce keeps ghost down without re-enabling
    const before = disabled.size;
    mgr.tick();
    assert.ok(disabled.has(ghostVanilla));
    assert.equal(disabled.has(ghostVanilla), true);
    assert.ok(disabled.size >= before);
  });

  it("ignores neighbor actors outside the dungeon CELL", () => {
    const ids: Record<string, number> = {
      "b6be6:skyrim.esm": 0xb6be6,
      "a00:skyrim.esm": 0xa00,
      "a01:skyrim.esm": 0xa01,
    };
    const disabled = new Set<number>();
    const playerId = 0xff000001;
    const exteriorMob = 0xff000050;
    const cells: Record<number, string> = {
      [playerId]: "b6be6:skyrim.esm",
      [exteriorMob]: "3c:skyrim.esm",
    };
    let placed: number[] = [];
    let nextId = 0xf100;

    const mp: SkyMpDungeonApi = {
      getIdFromDesc(desc) {
        const k = String(desc).toLowerCase();
        if (k in ids) return ids[k]!;
        throw new Error(`unknown ${desc}`);
      },
      place() {
        const id = nextId++;
        placed.push(id);
        cells[id] = "b6be6:skyrim.esm";
        return id;
      },
      get(formId, prop) {
        if (formId === 0 && prop === "onlinePlayers") return [playerId];
        if (prop === "worldOrCellDesc") {
          return cells[formId] ?? "b6be6:skyrim.esm";
        }
        if (prop === "actorNeighbors") return [...placed, exteriorMob];
        if (prop === "type") return "MpActor";
        if (prop === "isDead") return false;
        if (prop === "isDisabled") return disabled.has(formId);
        return undefined;
      },
      set(formId, prop, value) {
        if (prop === "isDisabled" && value === true) disabled.add(Number(formId));
        if (prop === "isDisabled" && value === false) disabled.delete(Number(formId));
      },
    };

    const presets = new DungeonPresetRegistry();
    presets.registerPreset({
      id: "pack",
      theme: "test",
      weight: 100,
      minAnchors: 2,
      maximumDifficulty: 5,
      pools: { "3": [{ templateId: "skeever", weight: 100 }] },
    });
    presets.registerTemplate({
      templateId: "skeever",
      baseFormId: "0x00023AB7",
      baseFormDesc: "23ab7:Skyrim.esm",
    });

    const mgr = new GlobalDungeonManager({
      mp,
      catalog: new DungeonCatalog({
        version: 1,
        generatedAt: "t",
        loadOrder: ["Skyrim.esm"],
        plugins: [{ name: "Skyrim.esm", size: 1, lastWriteTimeUtc: "t" }],
        cells: [
          {
            cellFormDesc: "b6be6:Skyrim.esm",
            editorId: "EmbershardMine01",
            interior: true,
            anchors: makeAnchors(2),
          },
        ],
      }),
      presets,
      difficulties: DIFF,
      random: new SeededRandom(3),
      rewardService: null,
      clock: { now: () => 1_000_000 },
      log: () => undefined,
    });

    const rt = mgr.registerDungeon({
      dungeonId: "cell_filter",
      enabled: true,
      mode: "preset",
      objective: { type: "CLEAR_ALL" },
      cell: "b6be6:Skyrim.esm",
      preset: "pack",
      actors: [],
      stashes: [],
      reset: { delaySeconds: 1, requireEmptyCell: false },
      lazySpawn: false,
    });
    assert.equal(rt.state, "ACTIVE");
    assert.equal(
      disabled.has(exteriorMob),
      false,
      "exterior neighbor must not be suppressed from dungeon audit",
    );
  });

  it("reinforce/audit does not flicker isDisabled false→true on known ghosts", () => {
    const ids: Record<string, number> = {
      "b6be6:skyrim.esm": 0xb6be6,
      "a00:skyrim.esm": 0xa00,
      "a01:skyrim.esm": 0xa01,
      "deadbeef:skyrim.esm": 0xdeadbeef,
    };
    const disabled = new Set<number>();
    const reenableCount = { n: 0 };
    const playerId = 0xff000001;
    const ghostVanilla = 0xdeadbeef;
    let placed: number[] = [];
    let nextId = 0xf100;

    const mp: SkyMpDungeonApi = {
      getIdFromDesc(desc) {
        const k = String(desc).toLowerCase();
        if (k in ids) return ids[k]!;
        throw new Error(`unknown ${desc}`);
      },
      getDescFromId(formId) {
        for (const [k, v] of Object.entries(ids)) {
          if (v === formId) return k;
        }
        return `formid:${formId.toString(16)}`;
      },
      place() {
        const id = nextId++;
        placed.push(id);
        return id;
      },
      get(formId, prop) {
        if (formId === 0 && prop === "onlinePlayers") return [playerId];
        if (prop === "worldOrCellDesc") return "b6be6:skyrim.esm";
        if (prop === "actorNeighbors") return [...placed, ghostVanilla];
        if (prop === "type") return "MpActor";
        if (prop === "isDead") return false;
        if (prop === "isDisabled") return disabled.has(formId);
        return undefined;
      },
      set(formId, prop, value) {
        if (prop !== "isDisabled") return;
        if (value === false) reenableCount.n += 1;
        if (value === true) disabled.add(Number(formId));
        else disabled.delete(Number(formId));
      },
      lookupEspmRecordById(id) {
        if (id === ghostVanilla) return { record: { type: "ACHR" } };
        return { record: { type: "NPC_" } };
      },
    };

    const presets = new DungeonPresetRegistry();
    presets.registerPreset({
      id: "pack",
      theme: "test",
      weight: 100,
      minAnchors: 2,
      pools: { "3": [{ templateId: "skeever", weight: 100 }] },
    });
    presets.registerTemplate({
      templateId: "skeever",
      baseFormId: 0x23ab7,
      baseFormDesc: "23ab7:Skyrim.esm",
    });

    const mgr = new GlobalDungeonManager({
      mp,
      catalog: new DungeonCatalog({
        version: 1,
        generatedAt: "t",
        loadOrder: ["Skyrim.esm"],
        plugins: [{ name: "Skyrim.esm", size: 1, lastWriteTimeUtc: "t" }],
        cells: [
          {
            cellFormDesc: "b6be6:Skyrim.esm",
            editorId: "EmbershardMine01",
            interior: true,
            anchors: makeAnchors(2),
          },
        ],
      }),
      presets,
      difficulties: DIFF,
      random: new SeededRandom(4),
      rewardService: null,
      clock: { now: () => 2_000_000 },
      log: () => undefined,
    });

    mgr.registerDungeon({
      dungeonId: "no_flicker",
      enabled: true,
      mode: "preset",
      objective: { type: "CLEAR_ALL" },
      cell: "b6be6:Skyrim.esm",
      preset: "pack",
      actors: [],
      stashes: [],
      reset: { delaySeconds: 1, requireEmptyCell: false },
      lazySpawn: false,
    });
    assert.ok(disabled.has(ghostVanilla));
    const afterSpawn = reenableCount.n;
    mgr.tick();
    mgr.tick();
    mgr.tick();
    assert.equal(
      reenableCount.n,
      afterSpawn,
      "audit/reinforce must not set isDisabled=false",
    );
    assert.ok(disabled.has(ghostVanilla));
  });

  it("suppressVanillaInDungeonCell ignores current runMobs and players", () => {
    const disabled = new Set<number>();
    const mp: SkyMpDungeonApi & { disabled: Set<number> } = {
      disabled,
      getIdFromDesc() {
        return 1;
      },
      place() {
        return 0xf200;
      },
      get(formId, prop) {
        if (formId === 0 && prop === "onlinePlayers") return [0xff000010];
        if (prop === "worldOrCellDesc") return "b6be6:skyrim.esm";
        if (prop === "isDisabled") return disabled.has(formId);
        if (prop === "isDead") return false;
        if (prop === "type") return "MpActor";
        return undefined;
      },
      set(formId, prop, value) {
        if (prop === "isDisabled" && value === true) disabled.add(Number(formId));
        if (prop === "isDisabled" && value === false) disabled.delete(Number(formId));
      },
    };

    const presets = new DungeonPresetRegistry();
    presets.registerPreset({
      id: "pack",
      theme: "test",
      weight: 100,
      minAnchors: 2,
      pools: { "3": [{ templateId: "skeever", weight: 100 }] },
    });
    presets.registerTemplate({
      templateId: "skeever",
      baseFormId: 0x23ab7,
      baseFormDesc: "23ab7:Skyrim.esm",
    });

    // Minimal: use PendingVanillaSuppression directly via manager after register is heavy;
    // verify whitelist logic through suppressVanillaInDungeonCell with a registered dungeon.
    const ids: Record<string, number> = {
      "b6be6:skyrim.esm": 0xb6be6,
      "a00:skyrim.esm": 0xa00,
      "a01:skyrim.esm": 0xa01,
    };
    mp.getIdFromDesc = (desc: string) => {
      const k = String(desc).toLowerCase();
      if (k in ids) return ids[k]!;
      throw new Error(desc);
    };

    const mgr = new GlobalDungeonManager({
      mp,
      catalog: new DungeonCatalog({
        version: 1,
        generatedAt: "t",
        loadOrder: ["Skyrim.esm"],
        plugins: [{ name: "Skyrim.esm", size: 1, lastWriteTimeUtc: "t" }],
        cells: [
          {
            cellFormDesc: "b6be6:Skyrim.esm",
            editorId: "EmbershardMine01",
            interior: true,
            anchors: makeAnchors(2),
          },
        ],
      }),
      presets,
      difficulties: DIFF,
      random: new SeededRandom(2),
      rewardService: null,
      log: () => undefined,
      clock: { now: () => 1 },
    });

    const rt = mgr.registerDungeon({
      dungeonId: "g2",
      enabled: true,
      mode: "preset",
      objective: { type: "CLEAR_ALL" },
      cell: "b6be6:Skyrim.esm",
      preset: "pack",
      actors: [],
      stashes: [],
      reset: { delaySeconds: 1, requireEmptyCell: false },
    });
    assert.equal(rt.state, "ACTIVE");
    const mob = rt.runMobs[0]!;
    assert.equal(
      mgr.suppressVanillaInDungeonCell(mob.formId, "b6be6:Skyrim.esm"),
      false,
    );
    assert.equal(
      mgr.suppressVanillaInDungeonCell(0xff000010, "b6be6:Skyrim.esm"),
      false,
    );
    assert.equal(
      mgr.suppressVanillaInDungeonCell(0xabc123, "b6be6:Skyrim.esm", "abc123:Skyrim.esm"),
      true,
    );
    assert.ok(disabled.has(0xabc123));
  });
});
