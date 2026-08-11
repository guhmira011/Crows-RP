import assert from "node:assert/strict";
import test from "node:test";
import { InteractionType } from "../src/interaction-types";
import { LootAuthorizationService } from "../src/loot-authorization.service";
import {
  DEFAULT_LOOT_POLICY,
  resolveLootPolicy,
} from "../src/loot-policy";
import { CrowsMonsterRegistry } from "../src/crows-monster-registry";
import { WorldLootGuard } from "../src/world-loot-guard";
import { createLootServices } from "../src/index";

function makeMpHarness() {
  const state = {
    activate: null as null | ((t: number, c: number) => boolean | void),
    take: null as
      | null
      | ((
          source: number,
          actor: number,
          baseId: number,
          count: number,
        ) => boolean | void),
    props: new Map<string, unknown>(),
    setCalls: [] as Array<{ formId: number; prop: string; value: unknown }>,
    records: new Map<number, { type: string; editorId?: string }>(),
    packets: [] as Array<{ userId: number; json: string }>,
    placed: [] as number[],
    nextPlaceId: 0xff900001,
  };

  const mp = {
    get: (formId: number, prop: string) => {
      return state.props.get(`${formId}:${prop}`);
    },
    set: (formId: number, prop: string, value: unknown) => {
      state.setCalls.push({ formId, prop, value });
      state.props.set(`${formId}:${prop}`, value);
    },
    place: (baseFormId: number) => {
      const id = state.nextPlaceId++;
      state.placed.push(id);
      state.props.set(`${id}:type`, "MpObjectReference");
      state.props.set(`${id}:baseDesc`, `${baseFormId.toString(16)}:Skyrim.esm`);
      state.records.set(baseFormId, { type: "CONT", editorId: "Barrel01" });
      return id;
    },
    sendCustomPacket: (userId: number, json: string) => {
      state.packets.push({ userId, json });
    },
    getIdFromDesc: (desc: string) => parseInt(desc.split(":")[0], 16),
    lookupEspmRecordById: (id: number) => {
      const rec = state.records.get(id);
      return rec ? { record: { id, type: rec.type, editorId: rec.editorId } } : {};
    },
    getUserByActor: (actorId: number): number => {
      // Players de teste: 0xff000001..0xff0fffff. Mobs placed: 0xff2xxxxx+.
      if (actorId >= 0xff000000 && actorId < 0xff200000) return 1;
      return -1;
    },
    get onActivate() {
      return state.activate;
    },
    set onActivate(fn: ((t: number, c: number) => boolean | void) | null) {
      state.activate = fn;
    },
    get onTakeItem() {
      return state.take;
    },
    set onTakeItem(
      fn:
        | ((
            source: number,
            actor: number,
            baseId: number,
            count: number,
          ) => boolean | void)
        | null,
    ) {
      state.take = fn;
    },
    onDropItem: null as null,
  };

  return { mp, state };
}

function seedActor(
  state: ReturnType<typeof makeMpHarness>["state"],
  formId: number,
  opts: { isDead: boolean; baseId?: number },
) {
  const baseId = opts.baseId ?? 0x23abe;
  state.props.set(`${formId}:type`, "MpActor");
  state.props.set(`${formId}:isDead`, opts.isDead);
  state.props.set(`${formId}:baseDesc`, `${baseId.toString(16)}:Skyrim.esm`);
  state.props.set(`${formId}:inventory`, {
    entries: [{ baseId: 0x3ad74, count: 1 }],
  });
  state.records.set(baseId, { type: "NPC_" });
}

test("policy defaults: Crows corpse permitido; vanilla bloqueado; global deprecated off", () => {
  const policy = resolveLootPolicy();
  assert.equal(policy.allowCrowsMonsterLoot, true);
  assert.equal(policy.allowVanillaCorpseLoot, false);
  assert.equal(policy.allowCorpseLoot, false);
});

test("1) mob Crows vivo → não é Corpse lootável (classifica Actor)", () => {
  const { auth } = createLootServices();
  // Actor vivo: interação non-loot permitida; loot de cadáver não se aplica
  const living = auth.canInteract({ interactionType: InteractionType.Actor });
  assert.equal(living.allowed, true);
  assert.equal(living.reason, "non_loot_interaction");
});

test("2) mob Crows morto → corpse permitido", () => {
  const auth = new LootAuthorizationService(resolveLootPolicy());
  const d = auth.canInteract({
    interactionType: InteractionType.Corpse,
    isCrowsMonster: true,
  });
  assert.equal(d.allowed, true);
  assert.equal(d.reason, "crows_monster_corpse_allowed");
});

test("3) onTakeItem de corpse Crows → permitido (auth)", () => {
  const auth = new LootAuthorizationService(resolveLootPolicy());
  const d = auth.canInteract({
    interactionType: InteractionType.Corpse,
    isContainerTransfer: true,
    isCrowsMonster: true,
  });
  assert.equal(d.allowed, true);
});

test("4) corpse vanilla → bloqueado", () => {
  const auth = new LootAuthorizationService(resolveLootPolicy());
  const d = auth.canInteract({
    interactionType: InteractionType.Corpse,
    isCrowsMonster: false,
  });
  assert.equal(d.allowed, false);
  assert.equal(d.reason, "VANILLA_CORPSE_LOOT_BLOCKED");
});

test("ALLOW_CROWS_MONSTER_LOOT=false bloqueia Crows corpse", () => {
  const auth = new LootAuthorizationService(
    resolveLootPolicy({
      ...DEFAULT_LOOT_POLICY,
      allowCrowsMonsterLoot: false,
    }),
  );
  assert.equal(
    auth.canInteract({
      interactionType: InteractionType.Corpse,
      isCrowsMonster: true,
    }).allowed,
    false,
  );
});

test("ALLOW_CORPSE_LOOT deprecated global ainda libera qualquer cadáver", () => {
  const auth = new LootAuthorizationService(
    resolveLootPolicy({
      ...DEFAULT_LOOT_POLICY,
      allowCorpseLoot: true,
      allowCrowsMonsterLoot: false,
      allowVanillaCorpseLoot: false,
    }),
  );
  assert.equal(
    auth.canInteract({
      interactionType: InteractionType.Corpse,
      isCrowsMonster: false,
    }).allowed,
    true,
  );
});

test("WorldLootGuard: Crows morto Activate+Take permitidos; vanilla bloqueado; vivo não é corpse", () => {
  const { mp, state } = makeMpHarness();
  const policy = resolveLootPolicy(DEFAULT_LOOT_POLICY);
  const auth = new LootAuthorizationService(policy);
  const crowsMonsters = new CrowsMonsterRegistry(mp);
  const guard = new WorldLootGuard({
    mp: mp as never,
    auth,
    policy,
    crowsMonsters,
    log: () => undefined,
  });
  guard.start();

  const crowsAlive = 0xff200001;
  const crowsDead = 0xff200002;
  const vanillaDead = 0x0008abcd; // formId baixo = NPC vanilla de célula, não mp.place

  seedActor(state, crowsAlive, { isDead: false });
  seedActor(state, crowsDead, { isDead: true });
  seedActor(state, vanillaDead, { isDead: true, baseId: 0x1 });

  crowsMonsters.register(crowsAlive, {
    spawnedByCrows: true,
    monsterId: "m1",
    templateId: "wolf",
    level: 1,
    zoneId: "z",
  });
  crowsMonsters.register(crowsDead, {
    spawnedByCrows: true,
    monsterId: "m2",
    templateId: "wolf",
    level: 1,
    zoneId: "z",
  });

  assert.ok(state.activate);
  assert.ok(state.take);

  // 1) vivo Crows → Activate permitido (Actor), não é loot de cadáver
  assert.equal(state.activate!(crowsAlive, 0xff000001), true);

  // 2) morto Crows → proxy CONT + pacote; Activate do cadáver retorna false (bloqueia NPC_ no-op)
  assert.equal(state.activate!(crowsDead, 0xff000001), false);
  assert.equal(state.placed.length, 1);
  assert.equal(state.packets.length, 1);
  const pkt = JSON.parse(state.packets[0].json) as {
    customPacketType: string;
    target: number;
  };
  assert.equal(pkt.customPacketType, "loot:openCorpse");
  assert.equal(pkt.target, state.placed[0]);

  // 3) TakeItem corpse Crows → permitido (auth); pós-proxy o inventário pode estar no CONT
  assert.equal(state.take!(crowsDead, 0xff000001, 0x3ad74, 1), true);
  // Take do proxy CONT também permitido
  assert.equal(state.take!(state.placed[0], 0xff000001, 0x3ad74, 1), true);

  // 4) vanilla morto → bloqueado
  assert.equal(state.activate!(vanillaDead, 0xff000001), false);
  assert.equal(state.take!(vanillaDead, 0xff000001, 0x3ad74, 1), false);

  guard.stop();
});

test("fallback: MpActor dinâmico morto sem registry (mp.place) → permitido como Crows", () => {
  const { mp, state } = makeMpHarness();
  const policy = resolveLootPolicy(DEFAULT_LOOT_POLICY);
  const auth = new LootAuthorizationService(policy);
  const crowsMonsters = new CrowsMonsterRegistry(mp);
  const guard = new WorldLootGuard({
    mp: mp as never,
    auth,
    policy,
    crowsMonsters,
    log: () => undefined,
  });
  guard.start();

  const placed = 0xff300001;
  seedActor(state, placed, { isDead: true });
  // sem registerCrowsMonster — fallback dinâmico não-player
  assert.equal(state.activate!(placed, 0xff000001), false);
  assert.equal(state.packets.length, 1);
  assert.equal(state.take!(state.placed[0], 0xff000001, 0x3ad74, 1), true);

  guard.stop();
});

test("fallback: actor dinâmico de player morto NÃO é tratado como Crows", () => {
  const { mp, state } = makeMpHarness();
  const policy = resolveLootPolicy(DEFAULT_LOOT_POLICY);
  const auth = new LootAuthorizationService(policy);
  const crowsMonsters = new CrowsMonsterRegistry(mp);
  // player actor id maps to userId 7
  mp.getUserByActor = (actorId: number) => (actorId === 0xff300099 ? 7 : -1);
  const guard = new WorldLootGuard({
    mp: mp as never,
    auth,
    policy,
    crowsMonsters,
    log: () => undefined,
  });
  guard.start();

  const playerCorpse = 0xff300099;
  seedActor(state, playerCorpse, { isDead: true });
  assert.equal(state.activate!(playerCorpse, 0xff000001), false);

  guard.stop();
});

test("8) Activate em corpse Crows move inventário para proxy CONT (sem loot procedural)", () => {
  const { mp, state } = makeMpHarness();
  const policy = resolveLootPolicy(DEFAULT_LOOT_POLICY);
  const auth = new LootAuthorizationService(policy);
  const crowsMonsters = new CrowsMonsterRegistry(mp);
  const guard = new WorldLootGuard({
    mp: mp as never,
    auth,
    policy,
    crowsMonsters,
    log: () => undefined,
  });
  guard.start();

  const corpse = 0xff200010;
  seedActor(state, corpse, { isDead: true });
  crowsMonsters.register(corpse, {
    spawnedByCrows: true,
    monsterId: "m3",
    templateId: "skeever",
    level: 2,
    zoneId: "z",
  });

  const before = structuredClone(state.props.get(`${corpse}:inventory`));

  assert.equal(state.activate!(corpse, 0xff000001), false);
  assert.equal(state.placed.length, 1);
  const proxyId = state.placed[0];

  // Cadáver esvaziado; itens no proxy (baseline nativo, sem roll procedural).
  assert.deepEqual(state.props.get(`${corpse}:inventory`), { entries: [] });
  assert.deepEqual(state.props.get(`${proxyId}:inventory`), before);

  guard.stop();
});

test("reason codes seletivos estáveis", () => {
  const { auth } = createLootServices();
  assert.equal(
    auth.canInteract({
      interactionType: InteractionType.Corpse,
      isCrowsMonster: false,
    }).reason,
    "VANILLA_CORPSE_LOOT_BLOCKED",
  );
  assert.equal(
    auth.canInteract({
      interactionType: InteractionType.Corpse,
      isCrowsMonster: true,
    }).reason,
    "crows_monster_corpse_allowed",
  );
});
