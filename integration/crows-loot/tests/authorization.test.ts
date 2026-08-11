import assert from "node:assert/strict";
import test from "node:test";
import { InteractionType } from "../src/interaction-types";
import { LootAuthorizationService } from "../src/loot-authorization.service";
import { DEFAULT_LOOT_POLICY, resolveLootPolicy } from "../src/loot-policy";
import { createLootServices } from "../src/index";

test("canInteract: defaults bloqueiam world pickup / harvest / corpse / mining; permitem player drops", () => {
  const { auth } = createLootServices();

  assert.equal(
    auth.canInteract({ interactionType: InteractionType.WorldPickup }).allowed,
    false,
  );
  assert.equal(
    auth.canInteract({ interactionType: InteractionType.Harvest }).allowed,
    false,
  );
  assert.equal(
    auth.canInteract({ interactionType: InteractionType.Corpse }).allowed,
    false,
  );
  assert.equal(
    auth.canInteract({ interactionType: InteractionType.Mining }).allowed,
    false,
  );
  assert.equal(
    auth.canInteract({
      interactionType: InteractionType.PlayerDrop,
      isPlayerDropAction: true,
    }).allowed,
    true,
  );
  assert.equal(
    auth.canInteract({ interactionType: InteractionType.PlayerDrop }).allowed,
    true,
  );
});

test("canInteract: defaults permitem container / door / actor / furniture", () => {
  const { auth } = createLootServices();
  for (const t of [
    InteractionType.Container,
    InteractionType.Door,
    InteractionType.Actor,
    InteractionType.Furniture,
    InteractionType.Other,
  ]) {
    assert.equal(
      auth.canInteract({ interactionType: t }).allowed,
      true,
      String(t),
    );
  }
});

test("canInteract: ALLOW_CORPSE_LOOT=true (deprecated) permite cadáver", () => {
  const auth = new LootAuthorizationService(
    resolveLootPolicy({ ...DEFAULT_LOOT_POLICY, allowCorpseLoot: true }),
  );
  assert.equal(
    auth.canInteract({ interactionType: InteractionType.Corpse }).allowed,
    true,
  );
});

test("canInteract: defaults bloqueiam vanilla corpse; permitem Crows corpse", () => {
  const { auth } = createLootServices();
  assert.equal(
    auth.canInteract({
      interactionType: InteractionType.Corpse,
      isCrowsMonster: false,
    }).allowed,
    false,
  );
  assert.equal(
    auth.canInteract({
      interactionType: InteractionType.Corpse,
      isCrowsMonster: true,
    }).allowed,
    true,
  );
});

test("canInteract: ALLOW_HARVEST=true permite flora", () => {
  const auth = new LootAuthorizationService(
    resolveLootPolicy({ ...DEFAULT_LOOT_POLICY, allowHarvest: true }),
  );
  assert.equal(
    auth.canInteract({ interactionType: InteractionType.Harvest }).allowed,
    true,
  );
});

test("canInteract: ALLOW_PLAYER_DROPS=false bloqueia drop e pickup de drop", () => {
  const auth = new LootAuthorizationService(
    resolveLootPolicy({ ...DEFAULT_LOOT_POLICY, allowPlayerDrops: false }),
  );
  assert.equal(
    auth.canInteract({
      interactionType: InteractionType.PlayerDrop,
      isPlayerDropAction: true,
    }).allowed,
    false,
  );
  assert.equal(
    auth.canInteract({ interactionType: InteractionType.PlayerDrop }).allowed,
    false,
  );
});

test("canInteract: ALLOW_PLAYER_DROPS=true permite drop e pickup de drop", () => {
  const auth = new LootAuthorizationService(
    resolveLootPolicy({ ...DEFAULT_LOOT_POLICY, allowPlayerDrops: true }),
  );
  assert.equal(
    auth.canInteract({
      interactionType: InteractionType.PlayerDrop,
      isPlayerDropAction: true,
    }).allowed,
    true,
  );
  assert.equal(
    auth.canInteract({ interactionType: InteractionType.PlayerDrop }).allowed,
    true,
  );
});

test("canInteract: ServerSpawned respeita allowServerSpawned", () => {
  const allow = new LootAuthorizationService(
    resolveLootPolicy({ ...DEFAULT_LOOT_POLICY, allowServerSpawned: true }),
  );
  const deny = new LootAuthorizationService(
    resolveLootPolicy({ ...DEFAULT_LOOT_POLICY, allowServerSpawned: false }),
  );
  assert.equal(
    allow.canInteract({ interactionType: InteractionType.ServerSpawned })
      .allowed,
    true,
  );
  assert.equal(
    deny.canInteract({ interactionType: InteractionType.ServerSpawned })
      .allowed,
    false,
  );
});

test("canInteract: deny de loot notifica; non-loot não", () => {
  const { auth } = createLootServices();
  assert.equal(
    auth.canInteract({ interactionType: InteractionType.WorldPickup })
      .notifyPlayer,
    true,
  );
  assert.equal(
    auth.canInteract({ interactionType: InteractionType.Door }).notifyPlayer,
    false,
  );
});

test("canInteract: reason codes estáveis", () => {
  const { auth } = createLootServices();
  assert.equal(
    auth.canInteract({ interactionType: InteractionType.WorldPickup }).reason,
    "WORLD_PICKUP_BLOCKED",
  );
  assert.equal(
    auth.canInteract({ interactionType: InteractionType.Corpse }).reason,
    "VANILLA_CORPSE_LOOT_BLOCKED",
  );
});

test("WorldLootGuard: activate world item retorna false; porta true", async () => {
  const { WorldLootGuard } = await import("../src/world-loot-guard");
  const { LootAuthorizationService: Auth } = await import(
    "../src/loot-authorization.service"
  );
  const policy = resolveLootPolicy(DEFAULT_LOOT_POLICY);
  const auth = new Auth(policy);

  const state = {
    activate: null as null | ((t: number, c: number) => boolean | void),
    records: new Map<number, { type: string; editorId?: string }>(),
    props: new Map<string, unknown>(),
  };

  const mp: {
    get: (formId: number, prop: string) => unknown;
    getIdFromDesc: (desc: string) => number;
    lookupEspmRecordById: (id: number) => {
      record?: { id: number; type: string; editorId?: string };
    };
    getUserByActor: () => number;
    onActivate: ((t: number, c: number) => boolean | void) | null;
    onTakeItem: null;
    onDropItem: null;
  } = {
    get: (formId: number, prop: string) => {
      if (prop === "type") return "MpObjectReference";
      if (prop === "baseDesc") return `${formId.toString(16)}:Skyrim.esm`;
      return state.props.get(`${formId}:${prop}`);
    },
    getIdFromDesc: (desc: string) => parseInt(desc.split(":")[0], 16),
    lookupEspmRecordById: (id: number) => {
      const rec = state.records.get(id);
      return rec ? { record: { id, type: rec.type, editorId: rec.editorId } } : {};
    },
    getUserByActor: () => 1,
    get onActivate() {
      return state.activate;
    },
    set onActivate(fn: ((t: number, c: number) => boolean | void) | null) {
      state.activate = fn;
    },
    onTakeItem: null,
    onDropItem: null,
  };

  state.records.set(0x10, { type: "WEAP" });
  state.records.set(0x20, { type: "DOOR" });

  // remap getIdFromDesc → known bases
  mp.get = (formId: number, prop: string) => {
    if (prop === "type") return "MpObjectReference";
    if (prop === "baseDesc") {
      if (formId === 0x10) return "10:Skyrim.esm";
      if (formId === 0x20) return "20:Skyrim.esm";
      return `${formId.toString(16)}:Skyrim.esm`;
    }
    return undefined;
  };

  const guard = new WorldLootGuard({
    mp: mp as never,
    auth,
    policy,
    log: () => undefined,
  });
  guard.start();

  assert.ok(state.activate);
  assert.equal(state.activate!(0x10, 0xff000001), false);
  assert.equal(state.activate!(0x20, 0xff000001), true);
  guard.stop();
});
