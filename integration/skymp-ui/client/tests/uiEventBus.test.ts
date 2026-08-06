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
