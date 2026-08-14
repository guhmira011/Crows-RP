import assert from "node:assert/strict";
import test from "node:test";
import { UiEventBus } from "../src/UiEventBus";
import { healthPercent } from "../../shared/schemas";

test("subscribe unsubscribe", () => {
  const bus = new UiEventBus({ log: () => undefined });
  let count = 0;
  const handler = () => {
    count += 1;
  };
  const off = bus.subscribe("ui:ready", handler);
  bus.emit("ui:ready", null);
  assert.equal(count, 1);
  off();
  bus.emit("ui:ready", null);
  assert.equal(count, 1);
});

test("duplicate handler ignored", () => {
  const bus = new UiEventBus({ log: () => undefined });
  let count = 0;
  const handler = () => {
    count += 1;
  };
  bus.subscribe("ui:show", handler);
  bus.subscribe("ui:show", handler);
  assert.equal(bus.listenerCount("ui:show"), 1);
  bus.emit("ui:show", null);
  assert.equal(count, 1);
});

test("unknown event rejected", () => {
  const bus = new UiEventBus({ log: () => undefined });
  assert.equal(bus.emit("hack:root", {}), false);
});

test("progression allocate events accepted", () => {
  const bus = new UiEventBus({ log: () => undefined });
  let skills = 0;
  let vital = 0;
  let request = 0;
  bus.subscribe("progression:allocate:skills", () => {
    skills += 1;
  });
  bus.subscribe("progression:allocate:vital", () => {
    vital += 1;
  });
  bus.subscribe("progression:request", () => {
    request += 1;
  });
  assert.equal(bus.emit("progression:allocate:skills", { allocations: { OneHanded: 3 } }), true);
  assert.equal(bus.emit("progression:allocate:vital", { vital: "Health" }), true);
  assert.equal(bus.emit("progression:request", null), true);
  assert.equal(skills, 1);
  assert.equal(vital, 1);
  assert.equal(request, 1);
  assert.equal(bus.emit("progression:allocate:vital", { vital: "Nope" }), false);
});

test("trade events accepted", () => {
  const bus = new UiEventBus({ log: () => undefined });
  let requests = 0;
  let hotkeys = 0;
  bus.subscribe("trade:request", () => {
    requests += 1;
  });
  bus.subscribe("trade:hotkey", () => {
    hotkeys += 1;
  });
  assert.equal(bus.emit("trade:request", { targetActorId: 1 }), true);
  assert.equal(bus.emit("trade:hotkey", { at: 1 }), true);
  assert.equal(requests, 1);
  assert.equal(hotkeys, 1);
});

test("invalid payload rejected — state untouched by handler", () => {
  const bus = new UiEventBus({ log: () => undefined });
  let called = false;
  bus.subscribe("hud:economy:update", () => {
    called = true;
  });
  assert.equal(bus.emit("hud:economy:update", { gold: -10 }), false);
  assert.equal(called, false);
});

test("handler error captured", () => {
  const logs: string[] = [];
  const bus = new UiEventBus({
    log: (e) => logs.push(e.message),
  });
  bus.subscribe("ui:hide", () => {
    throw new Error("boom");
  });
  assert.equal(bus.emit("ui:hide", null), true);
  assert.ok(logs.some((m) => m.includes("handler error")));
});

test("healthPercent clamp", () => {
  assert.equal(healthPercent(50, 100), 50);
  assert.equal(healthPercent(150, 100), 100);
  assert.equal(healthPercent(-10, 100), 0);
  assert.equal(healthPercent(10, 0), 0);
});
