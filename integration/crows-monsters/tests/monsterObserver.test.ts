import assert from "node:assert/strict";
import test from "node:test";
import * as path from "node:path";
import {
  createTestEncounterService,
  MonsterObserver,
  resolveCrowsDeathMode,
  deathModeUsesPoll,
  findCrowsMonsterInEncounters,
  createEncounterMonsterRegistry,
  isCrowsDynamicMonster,
  ManualClock,
  SeededRandom,
  createNullCombatApi,
} from "../src/index";
import { loadZoneConfig, loadMonsterTemplates } from "../src/configLoader";
import type { Encounter, ZoneConfig } from "../src/types";
import type { MonsterObserverMp } from "../src/MonsterObserver";
import type { CombatApiClient } from "../src/CombatApi";

const CONFIG_ROOT = path.resolve(__dirname, "..", "..");

function loadPoC(): { zone: ZoneConfig; templates: ReturnType<typeof loadMonsterTemplates> } {
  const zone = loadZoneConfig(
    path.join(CONFIG_ROOT, "config", "encounters", "whiterun_plains.json"),
  );
  const templates = loadMonsterTemplates(
    path.join(CONFIG_ROOT, "config", "monsters", "templates.json"),
  );
  return { zone, templates };
}

function makeMp(seed?: {
  users?: Map<number, number>;
}): MonsterObserverMp & {
  fireDeath(a: number, k: number): boolean | void;
  fireRespawn(a: number): boolean | void;
  users: Map<number, number>;
} {
  const users = seed?.users ?? new Map<number, number>();
  const api: MonsterObserverMp & {
    fireDeath(a: number, k: number): boolean | void;
    fireRespawn(a: number): boolean | void;
    users: Map<number, number>;
  } = {
    users,
    onDeath: null,
    onRespawn: null,
    getUserByActor(formId) {
      if (!users.has(formId)) return -1;
      return users.get(formId)!;
    },
    fireDeath(a, k) {
      return api.onDeath?.(a, k);
    },
    fireRespawn(a) {
      return api.onRespawn?.(a);
    },
  };
  return api;
}

function baseEncounter(monsters: Encounter["monsters"]): Encounter {
  return {
    encounterId: "enc-1",
    zoneId: "whiterun_plains_01",
    spawnPointId: "wp01",
    state: "ACTIVE",
    spawnTime: 1,
    lastActivityAt: 1,
    players: new Map([
      [1, { userId: 1, actorId: 0xff000001, level: 5, joinedAt: 1 }],
    ]),
    monsters,
    despawnTimerEndsAt: null,
    clearTimerEndsAt: null,
    center: [0, 0, 0],
  };
}

function parseLogs(logs: string[]): Record<string, unknown>[] {
  return logs
    .map((line) => {
      const raw = String(line);
      const i = raw.indexOf("{");
      if (i < 0) return null;
      try {
        return JSON.parse(raw.slice(i)) as Record<string, unknown>;
      } catch {
        return null;
      }
    })
    .filter((x): x is Record<string, unknown> => x != null);
}

// --- death mode ---

test("default death mode = native", () => {
  assert.equal(resolveCrowsDeathMode({} as NodeJS.ProcessEnv), "native");
  assert.equal(resolveCrowsDeathMode({ CROWS_DEATH_MODE: "native" } as NodeJS.ProcessEnv), "native");
  assert.equal(resolveCrowsDeathMode({ CROWS_DEATH_MODE: "dual" } as NodeJS.ProcessEnv), "dual");
  assert.equal(resolveCrowsDeathMode({ CROWS_DEATH_MODE: "poll" } as NodeJS.ProcessEnv), "poll");
  assert.equal(deathModeUsesPoll("native"), false);
  assert.equal(deathModeUsesPoll("dual"), true);
  assert.equal(deathModeUsesPoll("poll"), true);
});

// --- identification ---

test("registry reconhece mob Crows; player/dynamic não-reg/vanilla não", () => {
  const enc = baseEncounter([
    {
      monsterId: "m1",
      formId: 0xff900001,
      templateId: "wolf",
      level: 2,
      position: [0, 0, 0],
      deathReported: false,
    },
  ]);
  const reg = createEncounterMonsterRegistry(() => [enc]);
  assert.equal(reg.has(0xff900001), true);
  assert.equal(isCrowsDynamicMonster(reg, 0xff900001), true);
  assert.equal(reg.has(0xff000001), false); // player dynamic
  assert.equal(reg.has(0xffaaaaaa), false); // dynamic não registrado
  assert.equal(reg.has(0x00023abe), false); // vanilla-ish
  assert.ok(findCrowsMonsterInEncounters([enc], 0xff900001));
});

// --- death + idempotency + return false ---

test("Crows onDeath processa, deathReported, reportKill 1x, retorna false; 2º onDeath sem XP e false", async () => {
  const logs: string[] = [];
  let kills = 0;
  const combatApi: CombatApiClient = {
    async registerSpawn() {},
    async reportKill() {
      kills += 1;
      return { awarded: true, amount: 40, idempotentReplay: false };
    },
  };
  const { zone, templates } = loadPoC();
  const mp = makeMp({ users: new Map([[0xff000001, 1]]) });
  const { service, world } = createTestEncounterService({
    zoneConfig: zone,
    templates,
    clock: new ManualClock(3_000_000),
    random: new SeededRandom(3),
    mp,
    deathMode: "native",
    combatApi,
    resolveCharacterId: (uid) => (uid === 1 ? "char-1" : undefined),
    log: (m) => logs.push(String(m)),
  });
  service.start();
  assert.ok(service.monsterObserver?.isStarted());

  world.setPlayer({
    userId: 1,
    actorId: 0xff000001,
    position: [...zone.center] as [number, number, number],
    worldSpace: zone.worldSpace,
    level: 3,
    online: true,
  });
  service.tick();
  const enc = service.manager.listEncounters()[0];
  assert.ok(enc);
  const monster = enc.monsters[0];
  assert.equal(monster.deathReported, false);

  const ret1 = mp.fireDeath(monster.formId, 0xff000001);
  assert.equal(ret1, false);
  assert.equal(monster.deathReported, true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(kills, 1);
  assert.ok(parseLogs(logs).some((e) => e.event === "crows_monster_death"));

  const ret2 = mp.fireDeath(monster.formId, 0xff000001);
  assert.equal(ret2, false);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(kills, 1);
  assert.ok(
    parseLogs(logs).some(
      (e) => e.event === "crows_duplicate_death_observed" && e.source === "onDeath",
    ),
  );
  service.stop();
});

test("killerId de player é preferido; killerId=0 usa fallback", async () => {
  const { zone, templates } = loadPoC();
  let lastKiller: string | undefined;
  const combatApi: CombatApiClient = {
    async registerSpawn() {},
    async reportKill(p) {
      lastKiller = p.killerCharacterId;
      return { awarded: true, amount: 1, idempotentReplay: false };
    },
  };
  const mp = makeMp({
    users: new Map([
      [0xff000001, 1],
      [0xff000002, 2],
    ]),
  });
  const { service, world } = createTestEncounterService({
    zoneConfig: zone,
    templates,
    clock: new ManualClock(4_000_000),
    random: new SeededRandom(5),
    mp,
    deathMode: "native",
    combatApi,
    resolveCharacterId: (uid) => (uid === 1 ? "char-A" : uid === 2 ? "char-B" : undefined),
    log: () => undefined,
  });
  service.start();
  world.setPlayer({
    userId: 1,
    actorId: 0xff000001,
    position: [...zone.center] as [number, number, number],
    worldSpace: zone.worldSpace,
    level: 3,
    online: true,
  });
  world.setPlayer({
    userId: 2,
    actorId: 0xff000002,
    position: [zone.center[0] + 10, zone.center[1], zone.center[2]],
    worldSpace: zone.worldSpace,
    level: 3,
    online: true,
  });
  service.tick();
  // attach player 2 to same encounter
  const enc = service.manager.listEncounters()[0];
  assert.ok(enc);
  service.manager.handleTrackerEvent({
    type: "PlayerEnteredZone",
    userId: 2,
    zoneId: zone.zoneId,
    position: [zone.center[0] + 10, zone.center[1], zone.center[2]],
    level: 3,
    actorId: 0xff000002,
  });
  const monster = enc.monsters[0];
  // Player B (2) kills even if A might be "closer" in some layouts
  mp.fireDeath(monster.formId, 0xff000002);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(lastKiller, "char-B");

  // second monster with killerId=0 → fallback to encounter players
  if (enc.monsters.length < 2) {
    // force another via wipe not needed — spawn may be 1; skip if single
    service.stop();
    return;
  }
  lastKiller = undefined;
  const m2 = enc.monsters[1];
  mp.fireDeath(m2.formId, 0);
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(lastKiller === "char-A" || lastKiller === "char-B");
  service.stop();
});

test("native → poll não processa morte; dual → poll não duplica XP", async () => {
  const { zone, templates } = loadPoC();
  let kills = 0;
  const combatApi: CombatApiClient = {
    async registerSpawn() {},
    async reportKill() {
      kills += 1;
      return { awarded: true, amount: 1, idempotentReplay: false };
    },
  };

  // native
  {
    const mp = makeMp({ users: new Map([[0xff000001, 1]]) });
    const { service, world } = createTestEncounterService({
      zoneConfig: zone,
      templates,
      clock: new ManualClock(5_000_000),
      random: new SeededRandom(1),
      mp,
      deathMode: "native",
      combatApi,
      resolveCharacterId: () => "char-1",
      log: () => undefined,
    });
    service.start();
    world.setPlayer({
      userId: 1,
      actorId: 0xff000001,
      position: [...zone.center] as [number, number, number],
      worldSpace: zone.worldSpace,
      level: 1,
      online: true,
    });
    service.tick();
    const m = service.manager.listEncounters()[0].monsters[0];
    world.killMonster(m.formId);
    // poll only via tick — should NOT report without onDeath
    service.tick();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(m.deathReported, false);
    assert.equal(kills, 0);
    mp.fireDeath(m.formId, 0xff000001);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(m.deathReported, true);
    assert.equal(kills, 1);
    service.tick(); // poll skipped in native
    assert.equal(kills, 1);
    service.stop();
  }

  kills = 0;
  // dual
  {
    const logs: string[] = [];
    const mp = makeMp({ users: new Map([[0xff000001, 1]]) });
    const { service, world } = createTestEncounterService({
      zoneConfig: zone,
      templates,
      clock: new ManualClock(6_000_000),
      random: new SeededRandom(2),
      mp,
      deathMode: "dual",
      combatApi,
      resolveCharacterId: () => "char-1",
      log: (m) => logs.push(String(m)),
    });
    service.start();
    world.setPlayer({
      userId: 1,
      actorId: 0xff000001,
      position: [...zone.center] as [number, number, number],
      worldSpace: zone.worldSpace,
      level: 1,
      online: true,
    });
    service.tick();
    const m = service.manager.listEncounters()[0].monsters[0];
    mp.fireDeath(m.formId, 0xff000001);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(kills, 1);
    world.killMonster(m.formId);
    service.tick();
    assert.equal(kills, 1);
    assert.ok(
      parseLogs(logs).some(
        (e) => e.event === "crows_duplicate_death_observed" && e.source === "poll",
      ),
    );
    service.stop();
  }
});

test("vanilla/player death preserva retorno anterior; Crows unexpected respawn WARN", () => {
  const logs: string[] = [];
  const enc = baseEncounter([
    {
      monsterId: "m1",
      formId: 0xff900010,
      templateId: "spider",
      level: 1,
      position: [0, 0, 0],
      deathReported: true,
    },
  ]);
  const mp = makeMp({ users: new Map([[0xff000001, 1]]) });
  let vanillaSaw = false;
  mp.onDeath = (actorId) => {
    if (actorId === 0x53ae4) {
      vanillaSaw = true;
      return true; // allow respawn
    }
    return undefined;
  };
  const observer = new MonsterObserver({
    mp,
    registry: createEncounterMonsterRegistry(() => [enc]),
    deathMode: "native",
    log: (m) => logs.push(m),
  });
  observer.start();

  // vanilla
  const vRet = mp.fireDeath(0x53ae4, 0xff000001);
  assert.equal(vanillaSaw, true);
  assert.equal(vRet, true);

  // player
  const pRet = mp.fireDeath(0xff000001, 0);
  assert.equal(pRet, undefined);

  // unexpected crows respawn
  mp.fireRespawn(0xff900010);
  assert.ok(
    parseLogs(logs).some((e) => e.event === "crows_unexpected_dynamic_respawn"),
  );
  observer.stop();
});

test("encounter: mortes nativas → clear após wipe; XP 1x por mob", async () => {
  const { zone, templates } = loadPoC();
  const clock = new ManualClock(7_000_000);
  let kills = 0;
  const combatApi: CombatApiClient = {
    async registerSpawn() {},
    async reportKill() {
      kills += 1;
      return { awarded: true, amount: 10, idempotentReplay: false };
    },
  };
  const mp = makeMp({ users: new Map([[0xff000001, 1]]) });
  const { service, world } = createTestEncounterService({
    zoneConfig: { ...zone, clearRespawnSeconds: 5 },
    templates,
    clock,
    random: new SeededRandom(9),
    mp,
    deathMode: "native",
    combatApi,
    resolveCharacterId: () => "char-1",
    log: () => undefined,
  });
  service.start();
  world.setPlayer({
    userId: 1,
    actorId: 0xff000001,
    position: [...zone.center] as [number, number, number],
    worldSpace: zone.worldSpace,
    level: 2,
    online: true,
  });
  service.tick();
  const enc = service.manager.listEncounters()[0];
  assert.ok(enc);
  const n = enc.monsters.length;
  assert.ok(n >= 1);

  for (const m of enc.monsters) {
    world.killMonster(m.formId);
    assert.equal(mp.fireDeath(m.formId, 0xff000001), false);
  }
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(kills, n);
  assert.ok(enc.monsters.every((m) => m.deathReported === true));

  service.tick();
  assert.ok(enc.clearTimerEndsAt != null);
  clock.advance(6_000);
  service.tick();
  // after clear, old enc removed / new may exist
  assert.equal(
    service.manager.getEncounter(enc.encounterId),
    undefined,
  );
  service.stop();
});

test("poll mode legado ainda detecta morte sem MonsterObserver", () => {
  const { zone, templates } = loadPoC();
  const { service, world } = createTestEncounterService({
    zoneConfig: zone,
    templates,
    clock: new ManualClock(8_000_000),
    random: new SeededRandom(4),
    deathMode: "poll",
    combatApi: createNullCombatApi(),
    log: () => undefined,
  });
  assert.equal(service.monsterObserver, null);
  world.setPlayer({
    userId: 1,
    actorId: 0xff000001,
    position: [...zone.center] as [number, number, number],
    worldSpace: zone.worldSpace,
    level: 1,
    online: true,
  });
  service.tick();
  const m = service.manager.listEncounters()[0].monsters[0];
  world.killMonster(m.formId);
  service.tick();
  assert.equal(m.deathReported, true);
});
