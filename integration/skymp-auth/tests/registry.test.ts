import assert from "node:assert/strict";
import test from "node:test";
import { PlayerSessionRegistry } from "../src/PlayerSessionRegistry";
import { AuthService } from "../src/AuthService";

test("registry set/get/remove", () => {
  const reg = new PlayerSessionRegistry();
  reg.set(1, {
    accountId: "a",
    characterId: "c",
    profileId: 10,
    connectedAt: 1,
  });
  assert.equal(reg.get(1)?.profileId, 10);
  assert.equal(reg.getByProfileId(10)?.characterId, "c");
  assert.equal(reg.findUserIdByCharacter("c"), 1);
  reg.remove(1);
  assert.equal(reg.get(1), undefined);
});

test("onLoginAttempt allows unknown and mapped profiles", () => {
  const kicks: number[] = [];
  const mp: {
    kick: (id: number) => void;
    on: () => undefined;
    onLoginAttempt?: (profileId: number) => boolean;
  } = {
    kick: (id: number) => {
      kicks.push(id);
    },
    on: () => undefined,
  };
  const service = new AuthService({
    apiBase: "http://127.0.0.1:8080",
    serviceKey: "k",
    serverId: "s",
    log: () => undefined,
  });
  service.attach(mp);
  assert.equal(mp.onLoginAttempt?.(42), true);
  service.registry.set(7, {
    accountId: "a",
    characterId: "c",
    profileId: 42,
    connectedAt: 1,
  });
  assert.equal(mp.onLoginAttempt?.(42), true);
  service.kickCharacterIfOnline(mp, "c");
  assert.deepEqual(kicks, [7]);
});
