import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DungeonDeathHook } from "../src/DungeonDeathHook";
import { GlobalDungeonManager } from "../src/GlobalDungeonManager";
import { MSG_ACTIVE, MSG_RESETTING } from "../src/DungeonLootAccess";
import type { DungeonConfig, SkyMpDungeonApi } from "../src/types";

describe("DungeonLootAccess + DeathHook", () => {
  it("PutItem denied in ACTIVE; hold returns false", () => {
    const dead = new Set<number>();
    const inventories: Record<number, { entries: unknown[] }> = {
      0xc001: { entries: [{ baseId: 1, count: 1 }] },
    };
    const mp: SkyMpDungeonApi & {
      onDeath: ((a: number, k: number) => boolean | void) | null;
      onRespawn: ((a: number) => boolean | void) | null;
    } = {
      onDeath: () => undefined,
      onRespawn: null,
      getIdFromDesc(d) {
        const m: Record<string, number> = {
          "aaa:skyrim.esm": 0xaaa,
          "chest:skyrim.esm": 0xc001,
          "dungeoncell:skyrim.esm": 1,
        };
        return m[String(d).toLowerCase()];
      },
      get(id, prop) {
        if (prop === "isDead") return dead.has(id);
        if (prop === "inventory") return inventories[id];
        if (id === 0 && prop === "onlinePlayers") return [];
        return undefined;
      },
      set(id, prop, v) {
        if (prop === "inventory") inventories[id] = v as typeof inventories[number];
        if (prop === "isDead" && v === false) dead.delete(id);
      },
    };

    const mgr = new GlobalDungeonManager({ mp, log: () => {} });
    const cfg: DungeonConfig = {
      dungeonId: "d1",
      enabled: true,
      objective: { type: "CLEAR_ALL" },
      cell: "dungeoncell:skyrim.esm",
      blockAllContainersInCell: true,
      reset: { delaySeconds: 10, requireEmptyCell: false },
      actors: [{ id: "a", reference: "aaa:skyrim.esm", required: true }],
      stashes: [{ stashId: "s", reference: "chest:skyrim.esm", required: true }],
    };
    mgr.registerDungeon(cfg);
    const access = mgr.getLootAccess();
    assert.equal(access.canPutInContainer(0xc001, 1), false);
    assert.equal(access.getBlockedMessage(0xc001), MSG_ACTIVE);

    const hook = new DungeonDeathHook(mp, mgr);
    hook.start();
    dead.add(0xaaa);
    const result = mp.onDeath!(0xaaa, 2);
    assert.equal(result, false);
    assert.equal(mgr.getRuntime("d1")!.state, "CLEARED");
    hook.stop();
  });

  it("DeathHook preserves false from Crows prev", () => {
    const mp: SkyMpDungeonApi & {
      onDeath: ((a: number, k: number) => boolean | void) | null;
      onRespawn: ((a: number) => boolean | void) | null;
    } = {
      onDeath: () => false,
      onRespawn: null,
      getIdFromDesc: () => 0,
    };
    const mgr = new GlobalDungeonManager({ mp, log: () => {} });
    const hook = new DungeonDeathHook(mp, mgr);
    hook.start();
    assert.equal(mp.onDeath!(1, 2), false);
    hook.stop();
  });

  it("RESETTING blocks containers", () => {
    let now = 0;
    const dead = new Set<number>([0xaaa]);
    const inventories: Record<number, { entries: unknown[] }> = {
      0xc001: { entries: [{ baseId: 1, count: 1 }] },
    };
    const mp: SkyMpDungeonApi = {
      getIdFromDesc(d) {
        const m: Record<string, number> = {
          "aaa:skyrim.esm": 0xaaa,
          "chest:skyrim.esm": 0xc001,
        };
        return m[String(d).toLowerCase()];
      },
      get(id, prop) {
        if (prop === "isDead") return dead.has(id);
        if (prop === "inventory") return inventories[id];
        if (id === 0 && prop === "onlinePlayers") return [];
        return undefined;
      },
      set(id, prop, v) {
        if (prop === "inventory") inventories[id] = v as typeof inventories[number];
        if (prop === "isDead" && v === false) dead.delete(id);
      },
    };
    const mgr = new GlobalDungeonManager({
      mp,
      clock: { now: () => now },
      log: () => {},
    });
    mgr.registerDungeon({
      dungeonId: "d1",
      enabled: true,
      objective: { type: "CLEAR_ALL" },
      reset: { delaySeconds: 1, requireEmptyCell: false },
      actors: [{ id: "a", reference: "aaa:skyrim.esm", required: true }],
      stashes: [{ stashId: "s", reference: "chest:skyrim.esm", required: true }],
    });
    // already dead at boot → CLEARED
    const rt = mgr.getRuntime("d1")!;
    assert.equal(rt.state, "CLEARED");
    now = 2000;
    const origSet = mp.set!.bind(mp);
    mp.set = (id, prop, v) => {
      if (prop === "isDead") return; // refuse revive
      return origSet(id, prop, v);
    };
    mgr.tick();
    assert.equal(mgr.getRuntime("d1")!.state, "INVALID");
    assert.equal(mgr.getLootAccess().canActivateStash(0xc001, 1), false);
    assert.ok(mgr.getLootAccess().getBlockedMessage(0xc001));
  });
});
