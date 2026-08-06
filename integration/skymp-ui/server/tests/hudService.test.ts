import assert from "node:assert/strict";
import test from "node:test";
import { HudService } from "../src/HudService";
import { HudPacketValidator } from "../src/HudPacketValidator";
import { PlayerHudRepository } from "../src/PlayerHudRepository";
import type { SessionBinding } from "../src/HudService";

test("reject client gold mutation", () => {
  const r = HudPacketValidator.rejectAuthoritativeClientMutation("hud:economy:update", {
    gold: 9999,
  });
  assert.equal(r.ok, false);
});

test("reject client identity mutation", () => {
  const r = HudPacketValidator.rejectAuthoritativeClientMutation("hud:identity:update", {
    level: 99,
  });
  assert.equal(r.ok, false);
});

test("hud:init and economy incremental", async () => {
  const sent: { userId: number; json: string }[] = [];
  const sessions = new Map<number, SessionBinding>([
    [
      1,
      {
        accountId: "acc",
        characterId: "char-1",
        profileId: 10,
        characterName: "Lucas Magno",
      },
    ],
  ]);

  const service = new HudService({
    svr: {
      sendCustomPacket: (userId, json) => sent.push({ userId, json }),
    },
    sessions: { get: (id) => sessions.get(id) },
    log: () => undefined,
    repository: new PlayerHudRepository(),
  });

  await service.sendInitialHudState(1);
  assert.equal(sent.length, 1);
  const init = JSON.parse(sent[0].json);
  assert.equal(init.customPacketType, "hud:init");
  assert.equal(init.characterName, "Lucas Magno");
  assert.equal(init.level, 1);
  assert.equal(init.gold, 0);
  assert.equal(init.profession, null);
  assert.equal(init.faction, null);

  service.updateEconomy(1, { gold: 1350 });
  assert.equal(sent.length, 2);
  const eco = JSON.parse(sent[1].json);
  assert.equal(eco.customPacketType, "hud:economy:update");
  assert.equal(eco.gold, 1350);
  assert.equal(eco.characterName, undefined);
});

test("ping responds with pong nonce", async () => {
  const sent: string[] = [];
  const sessions = new Map<number, SessionBinding>([
    [1, { accountId: "a", characterId: "c", profileId: 1, characterName: "A" }],
  ]);
  const service = new HudService({
    svr: { sendCustomPacket: (_u, json) => sent.push(json) },
    sessions: { get: (id) => sessions.get(id) },
    log: () => undefined,
  });
  await service.onCustomPacket(
    1,
    JSON.stringify({ customPacketType: "hud:ping", nonce: "abc", clientSentAt: 1 }),
  );
  const pong = JSON.parse(sent[0]);
  assert.equal(pong.customPacketType, "hud:pong");
  assert.equal(pong.nonce, "abc");
});

test("no session → no hud:init", async () => {
  const sent: string[] = [];
  const service = new HudService({
    svr: { sendCustomPacket: (_u, json) => sent.push(json) },
    sessions: { get: () => undefined },
    log: () => undefined,
  });
  await service.sendInitialHudState(99);
  assert.equal(sent.length, 0);
});
