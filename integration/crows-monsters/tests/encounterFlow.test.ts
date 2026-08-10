import assert from "node:assert/strict";
import test from "node:test";
import * as path from "node:path";
import { createTestEncounterService } from "../src/index";
import { ManualClock, SeededRandom } from "../src/util/helpers";
import { loadZoneConfig, loadMonsterTemplates } from "../src/configLoader";
import type { ZoneConfig } from "../src/types";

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

function setup(seed = 42) {
  const { zone, templates } = loadPoC();
  const clock = new ManualClock(1_000_000);
  const random = new SeededRandom(seed);
  const { service, world } = createTestEncounterService({
    zoneConfig: zone,
    templates,
    clock,
    random,
    autoStartTracker: false,
    log: () => undefined,
  });
  return { service, world, clock, zone };
}

function placeInZone(
  world: ReturnType<typeof setup>["world"],
  userId: number,
  zone: ZoneConfig,
  level: number,
  offset: [number, number, number] = [0, 0, 0],
) {
  world.setPlayer({
    userId,
    actorId: 0xff000000 + userId,
    position: [
      zone.center[0] + offset[0],
      zone.center[1] + offset[1],
      zone.center[2] + offset[2],
    ],
    worldSpace: zone.worldSpace,
    level,
    online: true,
  });
}

test("config loads Whiterun Plains with 8 spawn points and weak wildlife templates", () => {
  const { zone, templates } = loadPoC();
  assert.equal(zone.zoneId, "whiterun_plains_01");
  assert.equal(zone.regionName, "Whiterun Plains");
  assert.equal(zone.spawnPoints.length, 8);
  assert.equal(zone.maxEncounters, 1);
  assert.equal(zone.maxAlive, 3);
  assert.equal(zone.despawnSeconds, 20);
  assert.equal(zone.respawnSeconds, 25);
  assert.equal(zone.clearRespawnSeconds, 30);
  assert.equal(zone.levelRange.max, 5);
  assert.equal(templates.length, 4);
  const byId = Object.fromEntries(templates.map((t) => [t.templateId, t]));
  assert.equal(byId.skeever.baseFormId, 0x00023ab7); // EncSkeever (not EncSabreCat)
  assert.equal(byId.mudcrab.baseFormId, 0x000e4010); // EncMudcrabMedium
  assert.equal(byId.wolf.baseFormId, 0x00023abe); // EncWolf
  assert.equal(byId.spider.baseFormId, 0x00023aaa); // EncFrostbiteSpider
  assert.deepEqual(
    zone.spawnTable.map((s) => s.templateId).sort(),
    ["skeever", "spider", "wolf"],
  );
  assert.ok(zone.loot);
  assert.equal(zone.loot!.countMin, 0);
  assert.equal(zone.loot!.countMax, 5);
  assert.ok(zone.loot!.entries.length >= 5);
});

test("spawned monsters receive random loot stacks between 0 and 5", () => {
  const { service, world, zone } = setup(99);
  placeInZone(world, 1, zone, 8);
  service.tick();

  const enc = service.manager.listEncounters()[0];
  assert.ok(enc);
  assert.ok(enc.monsters.length >= 1);
  for (const monster of enc.monsters) {
    const inv = world.getMonsterInventory(monster.formId) ?? [];
    assert.ok(inv.length >= 0 && inv.length <= 5);
    for (const entry of inv) {
      assert.ok(entry.baseId > 0);
      assert.ok(entry.count >= 1);
    }
  }
});

test("first player entering zone creates encounter with 1–maxAlive monsters", () => {
  const { service, world, zone } = setup();
  placeInZone(world, 1, zone, 12);
  service.tick();

  const encs = service.manager.listEncounters();
  assert.equal(encs.length, 1);
  assert.equal(encs[0].zoneId, "whiterun_plains_01");
  assert.equal(encs[0].state, "ACTIVE");
  assert.ok(encs[0].players.has(1));
  assert.ok(encs[0].monsters.length >= 1 && encs[0].monsters.length <= zone.maxAlive);
  assert.equal(world.monsters.size, encs[0].monsters.length);
});

test("second and third players join the same encounter (no duplicate packs)", () => {
  const { service, world, zone } = setup(7);
  placeInZone(world, 1, zone, 10, [0, 0, 0]);
  service.tick();
  const first = service.manager.listEncounters()[0];
  const monsterCount = first.monsters.length;
  const encounterId = first.encounterId;

  placeInZone(world, 2, zone, 8, [50, 50, 0]);
  service.tick();
  placeInZone(world, 3, zone, 15, [100, -40, 0]);
  service.tick();

  const encs = service.manager.listEncounters();
  assert.equal(encs.length, 1);
  assert.equal(encs[0].encounterId, encounterId);
  assert.equal(encs[0].players.size, 3);
  assert.equal(encs[0].monsters.length, monsterCount);
  assert.equal(world.monsters.size, monsterCount);
});

test("monster levels use max player level ± variance, clamped to zone levelRange", () => {
  const { service, world, zone } = setup(99);
  placeInZone(world, 10, zone, 20);
  service.tick();
  const enc = service.manager.listEncounters()[0];
  assert.ok(enc);
  assert.equal([...enc.players.values()][0].level, 20);
  for (const m of enc.monsters) {
    assert.ok(m.level >= zone.levelRange.min);
    assert.ok(m.level <= zone.levelRange.max);
  }
});

test("all players leave → despawn after despawnSeconds", () => {
  const { service, world, clock, zone } = setup(3);
  placeInZone(world, 1, zone, 10);
  placeInZone(world, 2, zone, 10);
  service.tick();
  assert.equal(service.manager.listEncounters().length, 1);
  const encId = service.manager.listEncounters()[0].encounterId;
  const monsterCount = world.monsters.size;
  assert.ok(monsterCount > 0);

  world.removePlayer(1);
  world.removePlayer(2);
  service.tick();
  const pending = service.manager.getEncounter(encId);
  assert.ok(pending);
  assert.equal(pending.state, "DESPAWN_PENDING");

  clock.advance((zone.despawnSeconds - 1) * 1000);
  service.tick();
  assert.equal(service.manager.getEncounter(encId)?.state, "DESPAWN_PENDING");

  clock.advance(1000);
  service.tick();
  assert.equal(service.manager.getEncounter(encId), undefined);
  assert.equal(world.monsters.size, 0);
});

test("player returns before despawnSeconds → cancels despawn", () => {
  const { service, world, clock, zone } = setup(11);
  placeInZone(world, 1, zone, 10);
  service.tick();
  const encId = service.manager.listEncounters()[0].encounterId;

  world.removePlayer(1);
  service.tick();
  assert.equal(service.manager.getEncounter(encId)?.state, "DESPAWN_PENDING");

  clock.advance(5_000);
  placeInZone(world, 1, zone, 10);
  service.tick();
  assert.equal(service.manager.getEncounter(encId)?.state, "ACTIVE");
  assert.ok(service.manager.getEncounter(encId)!.players.has(1));

  clock.advance(zone.despawnSeconds * 1000);
  service.tick();
  // Still active — timer was cancelled
  assert.equal(service.manager.getEncounter(encId)?.state, "ACTIVE");
  assert.ok(world.monsters.size > 0);
});

test("cooldown blocks new encounter on same spawn point for respawnSeconds", () => {
  const { service, world, clock, zone } = setup(21);
  placeInZone(world, 1, zone, 10);
  service.tick();
  const spawnPointId = service.manager.listEncounters()[0].spawnPointId;

  world.removePlayer(1);
  service.tick();
  clock.advance(zone.despawnSeconds * 1000);
  service.tick();
  assert.equal(service.manager.listEncounters().length, 0);
  assert.ok(service.spawnPoints.isOnCooldown(zone.zoneId, spawnPointId));

  // Force only that spawn point enabled to verify cooldown
  const restricted: ZoneConfig = {
    ...zone,
    spawnPoints: zone.spawnPoints.map((sp) => ({
      ...sp,
      enabled: sp.id === spawnPointId,
    })),
  };
  service.zones.register(restricted);

  placeInZone(world, 1, zone, 10);
  service.tick();
  assert.equal(
    service.manager.listEncounters().length,
    0,
    "should not create while cooldown active on only enabled point",
  );

  clock.advance(zone.respawnSeconds * 1000);
  service.tick();
  placeInZone(world, 1, zone, 10);
  service.tick();
  assert.equal(service.manager.listEncounters().length, 1);
});

test("maxAlive never exceeds zone cap and maxEncounters is 1", () => {
  const { zone, templates } = loadPoC();
  const clock = new ManualClock(0);
  // Random that always picks highest weight bucket
  const random = {
    next: () => 0.999,
  };
  const { service, world } = createTestEncounterService({
    zoneConfig: zone,
    templates,
    clock,
    random,
    autoStartTracker: false,
    log: () => undefined,
  });

  placeInZone(world, 1, zone, 10);
  service.tick();
  const enc = service.manager.listEncounters()[0];
  assert.ok(enc.monsters.length <= zone.maxAlive);

  placeInZone(world, 2, zone, 10, [200, 0, 0]);
  placeInZone(world, 3, zone, 10, [-200, 0, 0]);
  service.tick();
  assert.equal(service.manager.listEncounters().length, 1);
});

test("debug commands list zones/players/encounters", () => {
  const { service, world, zone } = setup(5);
  placeInZone(world, 1, zone, 10);
  service.tick();

  const zones = service.debug.execute("list zones");
  assert.equal(zones.ok, true);
  assert.equal((zones.data as unknown[]).length, 1);

  const players = service.debug.execute("list players");
  assert.equal(players.ok, true);

  const encs = service.debug.execute("list");
  assert.equal(encs.ok, true);
  assert.equal((encs.data as unknown[]).length, 1);

  const monsters = service.debug.execute("list monsters");
  assert.equal(monsters.ok, true);
  assert.ok((monsters.data as unknown[]).length >= 1);
});

test("leaving retention radius (not just activation) triggers leave", () => {
  const { service, world, zone } = setup(33);
  placeInZone(world, 1, zone, 10);
  service.tick();
  assert.equal(service.tracker.getState(1)?.zoneId, zone.zoneId);

  // Move outside retention
  world.movePlayer(1, [
    zone.center[0] + zone.retentionRadius + 100,
    zone.center[1],
    zone.center[2],
  ]);
  service.tick();
  assert.equal(service.tracker.getState(1)?.zoneId, null);
  assert.equal(service.manager.listEncounters()[0]?.state, "DESPAWN_PENDING");
});

test("killing entire pack while staying in zone respawns after clearRespawnSeconds", () => {
  const { service, world, clock, zone } = setup(55);
  placeInZone(world, 1, zone, 5);
  service.tick();

  const first = service.manager.listEncounters()[0];
  assert.ok(first);
  const firstId = first.encounterId;
  const firstForms = first.monsters.map((m) => m.formId);
  assert.ok(firstForms.length >= 1);

  for (const formId of firstForms) {
    world.killMonster(formId);
  }
  service.tick();
  assert.ok(service.manager.getEncounter(firstId)?.clearTimerEndsAt != null);

  clock.advance((zone.clearRespawnSeconds - 1) * 1000);
  service.tick();
  assert.equal(service.manager.getEncounter(firstId)?.encounterId, firstId);

  clock.advance(1000);
  service.tick();

  const encs = service.manager.listEncounters();
  assert.equal(encs.length, 1);
  assert.notEqual(encs[0].encounterId, firstId);
  assert.equal(encs[0].state, "ACTIVE");
  assert.ok(encs[0].players.has(1));
  assert.ok(encs[0].monsters.length >= 1);
  assert.ok(encs[0].monsters.every((m) => !firstForms.includes(m.formId)));
});
