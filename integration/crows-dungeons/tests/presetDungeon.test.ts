import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { selectAnchorsForPreset } from "../src/AnchorSelection";
import type { CatalogAnchor } from "../src/catalogTypes";
import { DungeonMobRegistry } from "../src/DungeonMobRegistry";
import { DungeonPresetRegistry } from "../src/DungeonPresetRegistry";
import { PendingVanillaSuppressionQueue } from "../src/PendingVanillaSuppression";
import {
  GlobalDungeonManager,
} from "../src/GlobalDungeonManager";
import { DungeonCatalog } from "../src/DungeonCatalog";
import type { DungeonConfig, SkyMpDungeonApi } from "../src/types";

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
    id: "generic_skeever",
    groups: [{ templateId: "skeever", count: 6 }],
  });
  p.registerTemplate({
    templateId: "skeever",
    baseFormId: "0x00023AB7",
    baseFormDesc: "23ab7:Skyrim.esm",
  });
  return p;
}

function createFakeMp(opts?: {
  ids?: Record<string, number>;
  placeFailAt?: number;
}): SkyMpDungeonApi & {
  placed: number[];
  disabled: Set<number>;
  locational: Record<number, unknown>;
  placeCount: number;
  onlinePlayers: number[];
} {
  const ids = opts?.ids ?? {
    "chest:skyrim.esm": 0xc001,
    "b6be6:skyrim.esm": 0xb6be6,
    "a00:skyrim.esm": 0xa00,
    "a01:skyrim.esm": 0xa01,
    "a02:skyrim.esm": 0xa02,
    "a03:skyrim.esm": 0xa03,
    "a04:skyrim.esm": 0xa04,
    "a05:skyrim.esm": 0xa05,
    "a06:skyrim.esm": 0xa06,
    "a07:skyrim.esm": 0xa07,
    "a08:skyrim.esm": 0xa08,
    "a09:skyrim.esm": 0xa09,
  };
  let nextId = 0xf000;
  const placed: number[] = [];
  const disabled = new Set<number>();
  const locational: Record<number, unknown> = {};
  let placeCount = 0;
  const onlinePlayers: number[] = [];

  return {
    placed,
    disabled,
    locational,
    onlinePlayers,
    get placeCount() {
      return placeCount;
    },
    getIdFromDesc(desc: string) {
      const key = String(desc).toLowerCase();
      if (key in ids) return ids[key];
      throw new Error(`unknown desc ${desc}`);
    },
    place(_base: number) {
      placeCount += 1;
      if (opts?.placeFailAt != null && placeCount === opts.placeFailAt) {
        throw new Error("place boom");
      }
      const id = nextId++;
      placed.push(id);
      return id;
    },
    get(formId: number, prop: string) {
      if (formId === 0 && prop === "onlinePlayers") return onlinePlayers;
      if (prop === "isDead") return false;
      if (prop === "isDisabled") return disabled.has(formId);
      if (prop === "inventory") return { entries: [] };
      if (prop === "worldOrCellDesc") return "b6be6:skyrim.esm";
      return undefined;
    },
    set(formId: number, prop: string, value: unknown) {
      if (prop === "isDisabled" && value === true) disabled.add(formId);
      if (prop === "isDisabled" && value === false) disabled.delete(formId);
      if (prop === "locationalData") locational[formId] = value;
    },
  };
}

describe("AnchorSelection catalog-order", () => {
  it("10 anchors + 3 mobs → selects 3", () => {
    const r = selectAnchorsForPreset(makeAnchors(10), 3);
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.selected.length, 3);
  });

  it("3 anchors + 3 mobs → OK", () => {
    const r = selectAnchorsForPreset(makeAnchors(3), 3);
    assert.equal(r.ok, true);
  });

  it("2 anchors + 3 mobs → INVALID reason", () => {
    const r = selectAnchorsForPreset(makeAnchors(2), 3);
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.reason, /insufficient_anchors/);
  });
});

describe("DungeonPresetRegistry", () => {
  it("generic_skeever expands to 6 skeevers", () => {
    const p = makePresets();
    const preset = p.requirePreset("generic_skeever");
    assert.deepEqual(p.expandPreset(preset), [
      "skeever",
      "skeever",
      "skeever",
      "skeever",
      "skeever",
      "skeever",
    ]);
    assert.equal(p.totalMobs(preset), 6);
  });

  it("tiny presets expand to 2 mobs", () => {
    const p = makePresets();
    p.registerTemplate({
      templateId: "wolf",
      baseFormId: "0x00023ABE",
      baseFormDesc: "23abe:Skyrim.esm",
    });
    p.registerPreset({
      id: "tiny_skeever",
      theme: "cave",
      difficulty: 1,
      weight: 100,
      requiredAnchors: 2,
      groups: [{ templateId: "skeever", count: 2 }],
    });
    p.registerPreset({
      id: "tiny_wolf",
      theme: "wildlife",
      difficulty: 1,
      weight: 80,
      requiredAnchors: 2,
      groups: [{ templateId: "wolf", count: 2 }],
    });
    assert.deepEqual(p.expandPreset(p.requirePreset("tiny_skeever")), [
      "skeever",
      "skeever",
    ]);
    assert.deepEqual(p.expandPreset(p.requirePreset("tiny_wolf")), [
      "wolf",
      "wolf",
    ]);
    assert.equal(p.totalMobs(p.requirePreset("tiny_skeever")), 2);
    assert.equal(p.totalMobs(p.requirePreset("tiny_wolf")), 2);
  });

  it("expandFillAllAnchors ignores count and fills N", () => {
    const p = makePresets();
    const preset = p.requirePreset("generic_skeever");
    assert.deepEqual(p.expandFillAllAnchors(preset, 10), Array(10).fill("skeever"));
    assert.deepEqual(p.expandFillAllAnchors(preset, 1), ["skeever"]);
  });

  it("rejects unknown template", () => {
    const p = makePresets();
    p.registerPreset({
      id: "bad",
      groups: [{ templateId: "dragon", count: 1 }],
    });
    assert.deepEqual(p.validatePresetTemplates(p.requirePreset("bad")), [
      "dragon",
    ]);
  });

  it("rejects invalid count", () => {
    const p = new DungeonPresetRegistry();
    assert.throws(() =>
      p.registerPreset({
        id: "x",
        groups: [{ templateId: "skeever", count: 0 }],
      }),
    );
  });
});

describe("PendingVanillaSuppression", () => {
  it("resolves → disabled; unresolved → pending; pending does not throw", () => {
    const mp = createFakeMp();
    const logs: Record<string, unknown>[] = [];
    const q = new PendingVanillaSuppressionQueue(mp, (p) => logs.push(p));

    assert.equal(q.trySuppress("d1", "a00:Skyrim.esm"), true);
    assert.ok(mp.disabled.has(0xa00));
    assert.ok(logs.some((l) => l.event === "dungeon_anchor_suppressed"));

    assert.equal(q.trySuppress("d1", "missing:Skyrim.esm"), false);
    assert.equal(q.listPending("d1").length, 1);
    assert.ok(logs.some((l) => l.event === "dungeon_anchor_suppression_pending"));

    // later resolve
    (mp as { getIdFromDesc: (d: string) => number }).getIdFromDesc = (desc) => {
      if (String(desc).toLowerCase() === "missing:skyrim.esm") return 0xbeef;
      return createFakeMp().getIdFromDesc!(desc);
    };
    assert.equal(q.flushPending("d1"), 1);
    assert.ok(mp.disabled.has(0xbeef));
    assert.equal(q.listPending("d1").length, 0);

    // idempotent
    assert.equal(q.trySuppress("d1", "a00:Skyrim.esm"), true);
    assert.equal(q.isSuppressedFormId(0xa00), true);

    // reinforce is a no-op while already disabled (no enable→disable flicker)
    assert.equal(q.reinforce("d1"), 0);
    assert.ok(mp.disabled.has(0xa00));

    // If SkyMP re-enables, reinforce disables again without toggling first
    mp.disabled.delete(0xa00);
    assert.equal(q.reinforce("d1"), 1);
    assert.ok(mp.disabled.has(0xa00));
  });

  it("ensureDisabled never re-enables an already-disabled actor", () => {
    const enableEvents: Array<{ formId: number; value: boolean }> = [];
    const disabled = new Set<number>([0xa00]);
    const mp: SkyMpDungeonApi = {
      getIdFromDesc(desc) {
        if (String(desc).toLowerCase() === "a00:skyrim.esm") return 0xa00;
        throw new Error(desc);
      },
      get(formId, prop) {
        if (prop === "isDisabled") return disabled.has(formId);
        return undefined;
      },
      set(formId, prop, value) {
        if (prop !== "isDisabled") return;
        enableEvents.push({ formId: Number(formId), value: value === true });
        if (value === true) disabled.add(Number(formId));
        else disabled.delete(Number(formId));
      },
    };
    const q = new PendingVanillaSuppressionQueue(mp);
    assert.equal(q.trySuppress("d1", "a00:Skyrim.esm"), true);
    assert.equal(q.reinforce("d1"), 0);
    assert.equal(
      enableEvents.some((e) => e.value === false),
      false,
      "must never set isDisabled=false on reinforce/re-suppress",
    );
    assert.ok(disabled.has(0xa00));
  });
});

describe("DungeonMobRegistry", () => {
  it("O(1) lookup and generation clear", () => {
    const reg = new DungeonMobRegistry();
    reg.register(1, { dungeonId: "d", generation: 1, templateId: "skeever" });
    reg.register(2, { dungeonId: "d", generation: 2, templateId: "spider" });
    assert.equal(reg.get(1)?.templateId, "skeever");
    reg.clearDungeon("d", 1);
    assert.equal(reg.get(1), undefined);
    assert.equal(reg.get(2)?.generation, 2);
  });
});

describe("Preset dungeon runtime (generic_skeever ×6)", () => {
  function presetConfig(overrides?: Partial<DungeonConfig>): DungeonConfig {
    return {
      dungeonId: "embershard_test",
      enabled: true,
      mode: "preset",
      objective: { type: "CLEAR_ALL" },
      cell: "b6be6:Skyrim.esm",
      preset: "generic_skeever",
      anchorSelection: { mode: "catalog-order" },
      blockAllContainersInCell: true,
      reset: { delaySeconds: 1, requireEmptyCell: false },
      actors: [],
      stashes: [],
      ...overrides,
    };
  }

  it("CELL with 6 anchors → 6 skeevers", () => {
    const mp = createFakeMp();
    const mgr = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(6)),
      presets: makePresets(),
      log: () => undefined,
    });
    const rt = mgr.registerDungeon(presetConfig());
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.runMobs.length, 6);
    assert.ok(rt.runMobs.every((m) => m.templateId === "skeever"));
    assert.ok(rt.runMobs.every((m) => m.generation === 1));
    const anchors = new Set(rt.runMobs.map((m) => m.anchorReference));
    assert.equal(anchors.size, 6);
  });

  it("CELL with more than 6 → spawns 6 from shuffled catalog anchors (fixed groups)", () => {
    const mp = createFakeMp();
    const mgr = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(10)),
      presets: makePresets(),
      log: () => undefined,
    });
    const rt = mgr.registerDungeon(presetConfig());
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.runMobs.length, 6);
    assert.equal(rt.runPlan?.totalMobs, 6);
    assert.equal(rt.selectedAnchorRefs?.length, 6);
    const catalogRefs = new Set(
      makeAnchors(10).map((a) => a.referenceFormDesc.toLowerCase()),
    );
    for (const ref of rt.selectedAnchorRefs || []) {
      assert.ok(catalogRefs.has(ref));
    }
  });

  it("CELL with fewer anchors + fillAll → ACTIVE with mobCount===anchors", () => {
    const mp = createFakeMp();
    const mgr = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(5)),
      presets: makePresets(),
      log: () => undefined,
    });
    const rt = mgr.registerDungeon(presetConfig({ fillAllAnchors: true }));
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.runMobs.length, 5);
    assert.equal(rt.runPlan?.totalMobs, 5);
    assert.equal(rt.runPlan?.anchorCount, 5);
  });

  it("spawns with pending suppression still ACTIVE", () => {
    const mp = createFakeMp({ ids: { "b6be6:skyrim.esm": 0xb6be6 } });
    const mgr = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(6)),
      presets: makePresets(),
      log: () => undefined,
    });
    const rt = mgr.registerDungeon(presetConfig());
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.runMobs.length, 6);
    assert.ok(mgr.pendingSuppression.listPending("embershard_test").length > 0);
  });

  it("catalog missing → INVALID without crash", () => {
    const mp = createFakeMp();
    const mgr = new GlobalDungeonManager({
      mp,
      catalog: null,
      presets: makePresets(),
      log: () => undefined,
    });
    const rt = mgr.registerDungeon(presetConfig());
    assert.equal(rt.state, "INVALID");
    assert.equal(rt.invalidReason, "catalog_missing");
  });

  it("partial spawn failure → cleanup + INVALID + empty registry", () => {
    const mp = createFakeMp({ placeFailAt: 3 });
    const mgr = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(6)),
      presets: makePresets(),
      log: () => undefined,
    });
    const rt = mgr.registerDungeon(presetConfig());
    assert.equal(rt.state, "INVALID");
    assert.equal(mgr.mobRegistry.size(), 0);
    assert.equal(rt.runMobs.length, 0);
    assert.ok(mp.disabled.size >= 2);
  });

  it("5 dead → ACTIVE; 6th dead → CLEARED; hold native respawn", () => {
    const mp = createFakeMp();
    const kills: string[] = [];
    const mgr = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(6)),
      presets: makePresets(),
      clock: { now: () => 5000 },
      combatApi: {
        async reportKill(p) {
          kills.push(p.spawnId);
          return {};
        },
      },
      resolveCharacterId: () => "char-1",
      log: () => undefined,
    });
    (mp as SkyMpDungeonApi).getUserByActor = () => 1;

    const rt = mgr.registerDungeon(presetConfig());
    const mobs = [...rt.runMobs];
    assert.equal(mobs.length, 6);

    for (let i = 0; i < 5; i++) {
      mgr.onActorDeath(mobs[i].formId, 0xff000001);
      assert.equal(mgr.shouldHoldNativeRespawn(mobs[i].formId), true);
      assert.equal(rt.state, "ACTIVE");
    }

    mgr.onActorDeath(mobs[0].formId, 0xff000001); // duplicate XP blocked
    assert.equal(
      kills.filter((k) => k.includes(mobs[0].anchorReference)).length,
      1,
    );

    mgr.onActorDeath(mobs[5].formId, 0xff000001);
    assert.equal(rt.state, "CLEARED");
    assert.equal(mgr.shouldHoldNativeRespawn(mobs[5].formId), true);
  });

  it("registers combat spawn and awards XP on preset death", async () => {
    const mp = createFakeMp();
    const spawns: string[] = [];
    const kills: Array<{ spawnId: string; killer: string }> = [];
    const mgr = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(6)),
      presets: makePresets(),
      combatApi: {
        async registerSpawn(p) {
          spawns.push(p.spawnId);
        },
        async reportKill(p) {
          kills.push({ spawnId: p.spawnId, killer: p.killerCharacterId });
          return {};
        },
      },
      resolveCharacterId: () => "char-1",
      log: () => undefined,
    });
    (mp as SkyMpDungeonApi).getUserByActor = () => 1;

    const rt = mgr.registerDungeon(presetConfig());
    await new Promise((r) => setImmediate(r));
    assert.equal(spawns.length, 6);
    assert.ok(spawns.every((id) => id.startsWith("dungeon:embershard_test:")));
    assert.equal(mgr.isDungeonRunMob(rt.runMobs[0].formId), true);

    mgr.onActorDeath(rt.runMobs[0].formId, 0xff000001);
    await new Promise((r) => setImmediate(r));
    assert.equal(kills.length, 1);
    assert.equal(kills[0].killer, "char-1");
    assert.equal(kills[0].spawnId, spawns[0]);
  });

  it("reconciled death without killerId awards XP to player in cell", async () => {
    const mp = createFakeMp();
    mp.onlinePlayers.push(0xff000001);
    const kills: string[] = [];
    const mgr = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(6)),
      presets: makePresets(),
      combatApi: {
        async reportKill(p) {
          kills.push(p.killerCharacterId);
          return {};
        },
      },
      resolveCharacterId: () => "char-cell",
      log: () => undefined,
    });
    (mp as SkyMpDungeonApi).getUserByActor = (id) =>
      id === 0xff000001 ? 1 : -1;

    const rt = mgr.registerDungeon(presetConfig());
    mgr.onActorDeath(rt.runMobs[0].formId, 0);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(kills, ["char-cell"]);
  });

  it("containers blocked ACTIVE; allowed CLEARED", () => {
    const mp = createFakeMp();
    const mgr = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(6)),
      presets: makePresets(),
      log: () => undefined,
    });
    const rt = mgr.registerDungeon(presetConfig());
    const access = mgr.getLootAccess();
    const cell = "b6be6:skyrim.esm";
    access.observeContainer(0xb001, cell, "CONT");
    assert.equal(access.canActivateContainer(0xb001, 1, cell), false);

    for (const m of rt.runMobs) mgr.onActorDeath(m.formId, 0);
    assert.equal(rt.state, "CLEARED");
    assert.equal(access.canActivateContainer(0xb001, 1, cell), true);
  });

  it("reset → generation++ with 6 new formIds; late old death ignored", () => {
    let now = 1000;
    const mp = createFakeMp();
    const mgr = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(6)),
      presets: makePresets(),
      clock: { now: () => now },
      log: () => undefined,
    });
    const rt = mgr.registerDungeon(presetConfig());
    const oldIds = rt.runMobs.map((m) => m.formId);
    for (const id of oldIds) mgr.onActorDeath(id, 0);
    assert.equal(rt.state, "CLEARED");

    now = 1000 + 2000;
    mgr.tick();
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.generation, 2);
    assert.equal(rt.runMobs.length, 6);
    for (const id of oldIds) {
      assert.equal(mgr.mobRegistry.get(id), undefined);
      assert.ok(mp.disabled.has(id));
    }
    const newIds = new Set(rt.runMobs.map((m) => m.formId));
    for (const id of oldIds) assert.equal(newIds.has(id), false);
    for (const m of rt.runMobs) {
      assert.equal(m.generation, 2);
      assert.equal(m.templateId, "skeever");
    }

    // late death from gen1 must not affect gen2
    mgr.mobRegistry.register(oldIds[0], {
      dungeonId: rt.dungeonId,
      generation: 1,
      templateId: "skeever",
    });
    mgr.onActorDeath(oldIds[0], 0);
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.runMobs.filter((m) => !m.dead).length, 6);
  });
});

describe("Legacy mode non-regression", () => {
  it("legacy still ACTIVE with actors; no catalog/presets required", () => {
    const mp = createFakeMp({
      ids: {
        "aaa:skyrim.esm": 0xaaa,
        "bbb:skyrim.esm": 0xbbb,
        "dungeoncell:skyrim.esm": 0xce11,
      },
    });
    const mgr = new GlobalDungeonManager({
      mp,
      catalog: null,
      presets: null,
      log: () => undefined,
    });
    const rt = mgr.registerDungeon({
      dungeonId: "legacy_01",
      enabled: true,
      mode: "legacy",
      objective: { type: "CLEAR_ALL" },
      cell: "dungeoncell:skyrim.esm",
      blockAllContainersInCell: true,
      reset: { delaySeconds: 5, requireEmptyCell: true },
      actors: [
        { id: "a1", reference: "aaa:skyrim.esm", required: true },
        { id: "a2", reference: "bbb:skyrim.esm", required: true },
      ],
      stashes: [],
    });
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.mode, "legacy");
    assert.equal(rt.runMobs.length, 0);
    assert.equal(mgr.mobRegistry.size(), 0);
    mgr.onActorDeath(0xaaa);
    assert.equal(rt.aliveFormIds.length, 1);
    mgr.onActorDeath(0xbbb);
    assert.equal(rt.state, "CLEARED");
  });
});

describe("fillAllAnchors + autoPreset", () => {
  it("fillAllAnchors: 10 anchors → 10 skeevers (ignores preset count)", () => {
    const mp = createFakeMp();
    const mgr = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(10)),
      presets: makePresets(),
      log: () => undefined,
    });
    const rt = mgr.registerDungeon({
      dungeonId: "fill_all_test",
      enabled: true,
      mode: "preset",
      objective: { type: "CLEAR_ALL" },
      cell: "b6be6:Skyrim.esm",
      preset: "generic_skeever",
      fillAllAnchors: true,
      reset: { delaySeconds: 1, requireEmptyCell: false },
      actors: [],
      stashes: [],
    });
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.runMobs.length, 10);
    assert.equal(rt.pendingSpawn, false);
  });

  it("lazySpawn: no mobs until player in cell", () => {
    const mp = createFakeMp();
    const online = [9001];
    const origGet = mp.get!;
    mp.get = (formId: number, prop: string) => {
      if (formId === 0 && prop === "onlinePlayers") return online;
      return origGet(formId, prop);
    };

    const mgr = new GlobalDungeonManager({
      mp,
      catalog: makeCatalog(makeAnchors(4)),
      presets: makePresets(),
      log: () => undefined,
    });
    const rt = mgr.registerDungeon({
      dungeonId: "lazy_test",
      enabled: true,
      mode: "preset",
      objective: { type: "CLEAR_ALL" },
      cell: "b6be6:Skyrim.esm",
      preset: "generic_skeever",
      fillAllAnchors: true,
      lazySpawn: true,
      reset: { delaySeconds: 1, requireEmptyCell: false },
      actors: [],
      stashes: [],
    });
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.pendingSpawn, true);
    assert.equal(rt.runMobs.length, 0);

    mgr.tick();
    assert.equal(rt.pendingSpawn, false);
    assert.equal(rt.runMobs.length, 4);
  });

  it("registerAutoPresets registers dungeon cells; skips settlements", () => {
    const catalog = new DungeonCatalog({
      version: 1,
      generatedAt: "2026-08-11T00:00:00Z",
      loadOrder: ["Skyrim.esm"],
      plugins: [{ name: "Skyrim.esm", size: 1, lastWriteTimeUtc: "2026-08-11T00:00:00Z" }],
      cells: [
        {
          cellFormDesc: "111:Skyrim.esm",
          editorId: "EmbershardMine01",
          interior: true,
          anchors: makeAnchors(2),
        },
        {
          cellFormDesc: "222:Skyrim.esm",
          editorId: "SwindlersDen01",
          interior: true,
          anchors: makeAnchors(3),
        },
        {
          cellFormDesc: "333:Skyrim.esm",
          editorId: "WhiterunWarmaidens",
          interior: true,
          anchors: makeAnchors(2),
        },
        {
          cellFormDesc: "444:Skyrim.esm",
          editorId: "EmptyCave",
          interior: true,
          anchors: [],
        },
      ],
    });
    const mp = createFakeMp({
      ids: {
        "111:skyrim.esm": 0x111,
        "222:skyrim.esm": 0x222,
        "333:skyrim.esm": 0x333,
        "444:skyrim.esm": 0x444,
      },
    });
    const mgr = new GlobalDungeonManager({
      mp,
      catalog,
      presets: makePresets(),
      log: () => undefined,
    });
    const result = mgr.registerAutoPresets({
      enabled: true,
      preset: "generic_skeever",
      fillAllAnchors: true,
      minAnchors: 1,
      lazySpawn: true,
    });
    assert.equal(result.registered, 2);
    assert.equal(result.skipped, 2); // Warmaidens + empty
  });

  it("random selection: pools fill all anchors; reset rolls new (anti-repeat)", () => {
    const catalog = new DungeonCatalog({
      version: 1,
      generatedAt: "t",
      loadOrder: ["Skyrim.esm"],
      plugins: [{ name: "Skyrim.esm", size: 1, lastWriteTimeUtc: "t" }],
      cells: [
        {
          cellFormDesc: "cell:Skyrim.esm",
          editorId: "TestCave",
          interior: true,
          anchors: makeAnchors(8),
        },
      ],
    });
    const presets = makePresets();
    presets.registerPreset({
      id: "rand_a",
      theme: "cave",
      weight: 100,
      minAnchors: 2,
      maximumDifficulty: 5,
      pools: {
        "1": [{ templateId: "skeever", weight: 100 }],
      },
    });
    presets.registerPreset({
      id: "rand_b",
      theme: "cave",
      weight: 100,
      minAnchors: 2,
      maximumDifficulty: 5,
      pools: {
        "1": [{ templateId: "skeever", weight: 100 }],
      },
    });
    const difficulties = [
      {
        id: 1 as const,
        name: "VERY_EASY",
        weight: 100,
        rankDistribution: { "1": 1 },
        eliteRatio: 0,
      },
    ];
    const mp = createFakeMp({
      ids: {
        "cell:skyrim.esm": 0xabc,
        "a00:skyrim.esm": 0xa00,
        "a01:skyrim.esm": 0xa01,
        "a02:skyrim.esm": 0xa02,
        "a03:skyrim.esm": 0xa03,
        "a04:skyrim.esm": 0xa04,
        "a05:skyrim.esm": 0xa05,
        "a06:skyrim.esm": 0xa06,
        "a07:skyrim.esm": 0xa07,
      },
    });
    const { SeededRandom } = require("../src/rng") as typeof import("../src/rng");
    let nowMs = 1_000_000;
    const mgr = new GlobalDungeonManager({
      mp,
      catalog,
      presets,
      difficulties,
      random: new SeededRandom(5),
      log: () => undefined,
      clock: { now: () => nowMs },
    });
    const rt = mgr.registerDungeon({
      dungeonId: "rand_cave",
      enabled: true,
      mode: "preset",
      objective: { type: "CLEAR_ALL" },
      cell: "cell:Skyrim.esm",
      presetSelection: { mode: "random" },
      reset: { delaySeconds: 1, requireEmptyCell: false },
      actors: [],
      stashes: [],
    });
    assert.equal(rt.state, "ACTIVE");
    assert.ok(rt.presetId === "rand_a" || rt.presetId === "rand_b");
    const first = rt.presetId!;
    // fill-all: mobCount === anchorCount (not difficulty.mobCount / groups.count)
    assert.equal(rt.runMobs.length, 8);
    assert.equal(rt.runPlan?.totalMobs, 8);
    assert.equal(rt.difficulty, 1);

    // Mid-run: deaths do not reroll
    for (const m of [...rt.runMobs]) {
      mgr.onActorDeath(m.formId, 0);
    }
    assert.equal(rt.state, "CLEARED");
    assert.equal(rt.presetId, first);

    nowMs += 2000;
    mgr.tick(); // reset after delay
    assert.equal(rt.state, "ACTIVE");
    assert.equal(rt.generation, 2);
    assert.equal(rt.lastPresetId, first);
    assert.ok(rt.presetId === "rand_a" || rt.presetId === "rand_b");
    // With two equal options, anti-repeat should prefer the other
    assert.notEqual(rt.presetId, first);
    assert.equal(rt.runMobs.length, 8);
  });
});
