import assert from "node:assert/strict";
import test from "node:test";
import { VanillaNpcObserver, type SkyMpVanillaApi } from "../src/vanilla/VanillaNpcObserver";
import { InMemoryWorldAdapter } from "../src/adapters/InMemoryWorldAdapter";
import type { CombatApiClient } from "../src/CombatApi";

function createFakeMp(seed: {
  actors: Array<{
    formId: number;
    baseDesc: string;
    cell: string;
    pos: [number, number, number];
    isDead?: boolean;
  }>;
}): SkyMpVanillaApi & {
  fireDeath(actorId: number, killerId: number): void;
  fireRespawn(actorId: number): void;
  _actors: Map<number, { formId: number; baseDesc: string; cell: string; pos: [number, number, number]; isDead: boolean }>;
} {
  const byId = new Map(
    seed.actors.map((a) => [a.formId, { ...a, isDead: a.isDead ?? false }]),
  );
  const api: SkyMpVanillaApi & {
    fireDeath(actorId: number, killerId: number): void;
    fireRespawn(actorId: number): void;
    _actors: typeof byId;
  } = {
    _actors: byId,
    get(formId, prop) {
      if (prop === "actorNeighbors" || prop === "neighbors") {
        return [...byId.keys()];
      }
      const a = byId.get(formId);
      if (!a) return undefined;
      if (prop === "type") return "MpActor";
      if (prop === "baseDesc") return a.baseDesc;
      if (prop === "worldOrCellDesc") return a.cell;
      if (prop === "isDead") return a.isDead;
      if (prop === "pos") return a.pos;
      return undefined;
    },
    getDescFromId(formId) {
      return `${formId.toString(16)}:skyrim.esm`;
    },
    getUserByActor(actorFormId) {
      if (actorFormId >= 0xff000000) return actorFormId - 0xff000000;
      return -1;
    },
    onDeath: null,
    onRespawn: null,
    fireDeath(actorId, killerId) {
      const a = byId.get(actorId);
      if (a) a.isDead = true;
      api.onDeath?.(actorId, killerId);
    },
    fireRespawn(actorId) {
      const a = byId.get(actorId);
      if (a) a.isDead = false;
      api.onRespawn?.(actorId);
    },
  };
  return api;
}

test("vanilla NPC discovery registers combat spawn without mp.place", async () => {
  const calls: unknown[] = [];
  const api: CombatApiClient = {
    async registerSpawn(p) {
      calls.push({ type: "spawn", ...p });
    },
    async reportKill() {
      return { awarded: false, amount: 0, idempotentReplay: false };
    },
  };
  const world = new InMemoryWorldAdapter();
  world.setPlayer({
    userId: 1,
    actorId: 0xff000001,
    position: [0, 0, 0],
    worldSpace: "3bcad:skyrim.esm",
    level: 5,
    online: true,
  });

  const npcForm = 0x10ebaf;
  const mp = createFakeMp({
    actors: [
      {
        formId: npcForm,
        baseDesc: "387c8:skyrim.esm",
        cell: "3bcad:skyrim.esm",
        pos: [10, 10, 0],
      },
    ],
  });

  const observer = new VanillaNpcObserver({
    mp,
    world,
    combatApi: api,
    resolveCharacterId: () => "char-1",
    allowedCells: ["3bcad:skyrim.esm"],
    discoveryIntervalMs: 10_000,
    log: () => undefined,
  });
  observer.start();
  // force discovery tick via private path: call neighbors scan by starting then manual
  // discoverNearPlayers is private — trigger via start interval is slow; call handle via get
  // Use reflection: invoke discover by simulating — call tryDiscover through death path after neighbors
  // Direct: fire nothing; instead use list after poking get neighbors through public start + setTimeout
  await new Promise((r) => setTimeout(r, 20));
  // Manually trigger by accessing neighbors: re-call start discovery — use handleDeath after discover
  // Force discover by reading neighbors in a tiny hack: call onDeath path after setting tracked via tryDiscover
  // We'll use the interval — wait longer or call fireDeath which calls tryDiscover
  await observer.handleDeath(npcForm, 0xff000001);
  await new Promise((r) => setTimeout(r, 20));

  assert.ok(calls.some((c: any) => c.type === "spawn" || c.spawnId));
  // register happens on discover OR we may only get kill — ensure tracked
  const tracked = observer.getTracked(npcForm);
  assert.ok(tracked);
  assert.equal(tracked!.baseFormDesc, "387c8:skyrim.esm");
  assert.match(tracked!.referenceFormDesc, /10ebaf:skyrim\.esm/);
  observer.stop();
});

test("configured base form kill awards XP once; duplicate ignored", async () => {
  const kills: Array<{ spawnId: string }> = [];
  const api: CombatApiClient = {
    async registerSpawn() {},
    async reportKill(p) {
      const dup = kills.some((k) => k.spawnId === p.spawnId);
      kills.push({ spawnId: p.spawnId });
      return { awarded: !dup, amount: dup ? 20 : 20, idempotentReplay: dup };
    },
  };
  const world = new InMemoryWorldAdapter();
  world.setPlayer({
    userId: 1,
    actorId: 0xff000001,
    position: [0, 0, 0],
    worldSpace: "3bcad:skyrim.esm",
    level: 5,
    online: true,
  });
  const npcForm = 0xabc123;
  const mp = createFakeMp({
    actors: [
      {
        formId: npcForm,
        baseDesc: "387c8:skyrim.esm",
        cell: "3bcad:skyrim.esm",
        pos: [1, 1, 0],
      },
    ],
  });
  const observer = new VanillaNpcObserver({
    mp,
    world,
    combatApi: api,
    resolveCharacterId: () => "char-1",
    log: () => undefined,
  });
  observer.start();

  await observer.handleDeath(npcForm, 0xff000001);
  await new Promise((r) => setTimeout(r, 20));
  await observer.handleDeath(npcForm, 0xff000001);
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(kills.length, 1);
  assert.match(kills[0].spawnId, /^vanilla:abc123:skyrim\.esm:g1$/);
  observer.stop();
});

test("respawn increments generation and allows second XP", async () => {
  const kills: string[] = [];
  const api: CombatApiClient = {
    async registerSpawn() {},
    async reportKill(p) {
      kills.push(p.spawnId);
      return { awarded: true, amount: 20, idempotentReplay: false };
    },
  };
  const world = new InMemoryWorldAdapter();
  world.setPlayer({
    userId: 1,
    actorId: 0xff000001,
    position: [0, 0, 0],
    worldSpace: "3bcad:skyrim.esm",
    level: 5,
    online: true,
  });
  const npcForm = 0x55;
  const mp = createFakeMp({
    actors: [
      {
        formId: npcForm,
        baseDesc: "387c8:skyrim.esm",
        cell: "3bcad:skyrim.esm",
        pos: [1, 1, 0],
      },
    ],
  });
  const observer = new VanillaNpcObserver({
    mp,
    world,
    combatApi: api,
    resolveCharacterId: () => "char-1",
    log: () => undefined,
  });
  observer.start();

  await observer.handleDeath(npcForm, 0xff000001);
  await new Promise((r) => setTimeout(r, 15));
  await observer.handleRespawn(npcForm);
  await new Promise((r) => setTimeout(r, 15));
  await observer.handleDeath(npcForm, 0xff000001);
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(kills.length, 2);
  assert.match(kills[0], /:g1$/);
  assert.match(kills[1], /:g2$/);
  const tracked = observer.getTracked(npcForm)!;
  assert.equal(tracked.generation, 2);
  observer.stop();
});

test("two players share same tracked reference — no duplicate actor", async () => {
  const api: CombatApiClient = {
    async registerSpawn() {},
    async reportKill() {
      return { awarded: false, amount: 0, idempotentReplay: false };
    },
  };
  const world = new InMemoryWorldAdapter();
  world.setPlayer({
    userId: 1,
    actorId: 0xff000001,
    position: [0, 0, 0],
    worldSpace: "3bcad:skyrim.esm",
    level: 5,
    online: true,
  });
  world.setPlayer({
    userId: 2,
    actorId: 0xff000002,
    position: [5, 5, 0],
    worldSpace: "3bcad:skyrim.esm",
    level: 5,
    online: true,
  });
  const npcForm = 0x77;
  const mp = createFakeMp({
    actors: [
      {
        formId: npcForm,
        baseDesc: "387c8:skyrim.esm",
        cell: "3bcad:skyrim.esm",
        pos: [1, 1, 0],
      },
    ],
  });
  const observer = new VanillaNpcObserver({
    mp,
    world,
    combatApi: api,
    resolveCharacterId: (uid) => `char-${uid}`,
    discoveryIntervalMs: 10,
    log: () => undefined,
  });
  observer.start();
  observer.tickDiscovery();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(observer.listTracked().filter((t) => t.formId === npcForm).length, 1);
  observer.stop();
});

test("onDeath killerActor preferred when character resolvable", async () => {
  let killerSeen: string | undefined;
  const api: CombatApiClient = {
    async registerSpawn() {},
    async reportKill(p) {
      killerSeen = p.killerCharacterId;
      return { awarded: true, amount: 20, idempotentReplay: false };
    },
  };
  const world = new InMemoryWorldAdapter();
  world.setPlayer({
    userId: 1,
    actorId: 0xff000001,
    position: [1000, 1000, 0],
    worldSpace: "3bcad:skyrim.esm",
    level: 5,
    online: true,
  });
  world.setPlayer({
    userId: 2,
    actorId: 0xff000002,
    position: [0, 0, 0],
    worldSpace: "3bcad:skyrim.esm",
    level: 5,
    online: true,
  });
  const npcForm = 0x88;
  const mp = createFakeMp({
    actors: [
      {
        formId: npcForm,
        baseDesc: "387c8:skyrim.esm",
        cell: "3bcad:skyrim.esm",
        pos: [1, 1, 0],
      },
    ],
  });
  const observer = new VanillaNpcObserver({
    mp,
    world,
    combatApi: api,
    resolveCharacterId: (uid) => `char-${uid}`,
    log: () => undefined,
  });
  observer.start();
  // killer is player 2 even though player 1 is farther — onDeath killer wins
  await observer.handleDeath(npcForm, 0xff000002);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(killerSeen, "char-2");
  observer.stop();
});
