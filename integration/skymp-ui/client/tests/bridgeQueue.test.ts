import assert from "node:assert/strict";
import test from "node:test";
import { NetworkUiBridge } from "../src/NetworkUiBridge";
import { UiEventBus } from "../src/UiEventBus";

test("queue until ui:ready and prefer latest hud:init", () => {
  const executed: string[] = [];
  const bus = new UiEventBus({ log: () => undefined });
  const bridge = new NetworkUiBridge(
    {
      executeJavaScript: (src) => executed.push(src),
      setVisible: () => undefined,
      isVisible: () => true,
    },
    bus,
    () => undefined,
  );

  bridge.emitToUi("hud:init", {
    characterId: "a",
    characterName: "Old",
    level: 1,
    profession: null,
    faction: null,
    gold: 0,
    health: 100,
    maxHealth: 100,
    hunger: 100,
    latencyMs: null,
    connectionStatus: "online",
  });
  bridge.emitToUi("hud:init", {
    characterId: "a",
    characterName: "New",
    level: 2,
    profession: null,
    faction: null,
    gold: 10,
    health: 100,
    maxHealth: 100,
    hunger: 100,
    latencyMs: null,
    connectionStatus: "online",
  });
  bridge.emitToUi("hud:economy:update", { gold: 50 });

  assert.equal(bridge.isUiReady(), false);
  assert.ok(bridge.getQueueLength() >= 1);

  bus.emit("ui:ready", null);
  assert.equal(bridge.isUiReady(), true);
  assert.ok(executed.some((s) => s.includes("New")));
  assert.ok(!executed.some((s) => s.includes('"Old"')));
});

test("prepareForReload queues overlay events until the next ui:ready", () => {
  const executed: string[] = [];
  const bus = new UiEventBus({ log: () => undefined });
  const bridge = new NetworkUiBridge(
    {
      executeJavaScript: (src) => executed.push(src),
      setVisible: () => undefined,
      isVisible: () => true,
    },
    bus,
    () => undefined,
  );

  bus.emit("ui:ready", null);
  executed.length = 0;
  bridge.prepareForReload();
  assert.equal(bridge.isUiReady(), false);

  bridge.emitToUi("player:interact", {
    targetActorId: 4278190081,
    targetCharacterId: "char-b",
    name: "Ra Khir",
  });
  assert.equal(executed.length, 0);
  assert.ok(bridge.getQueueLength() >= 1);

  bus.emit("ui:ready", null);
  assert.equal(bridge.isUiReady(), true);
  assert.ok(executed.some((s) => s.includes("player:interact") && s.includes("Ra Khir")));
});
