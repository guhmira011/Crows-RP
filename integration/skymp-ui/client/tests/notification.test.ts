import assert from "node:assert/strict";
import test from "node:test";
import { NotificationController } from "../src/NotificationController";
import { NetworkUiBridge } from "../src/NetworkUiBridge";
import { UiEventBus } from "../src/UiEventBus";

function make() {
  const bus = new UiEventBus({ log: () => undefined });
  // Mark UI ready
  const bridge = new NetworkUiBridge(
    { executeJavaScript: () => undefined, setVisible: () => undefined, isVisible: () => true },
    bus,
    () => undefined,
  );
  bus.emit("ui:ready", null);
  return new NotificationController(bridge, () => undefined);
}

test("notification queue limits to 5 visible", () => {
  const ctrl = make();
  for (let i = 0; i < 7; i++) {
    ctrl.show({
      id: `n${i}`,
      type: "info",
      message: `msg ${i}`,
      createdAt: Date.now() + i,
    });
  }
  assert.equal(ctrl.getVisible().length, 5);
  assert.equal(ctrl.getPendingCount(), 2);
  ctrl.onDismissed("n0");
  assert.equal(ctrl.getVisible().length, 5);
  assert.equal(ctrl.getPendingCount(), 1);
});

test("reject negative gold-like invalid notification message empty", () => {
  const ctrl = make();
  ctrl.show({
    id: "x",
    type: "info",
    message: "",
    createdAt: Date.now(),
  });
  assert.equal(ctrl.getVisible().length, 0);
});
