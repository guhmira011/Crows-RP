import assert from "node:assert/strict";
import test from "node:test";
import { PingService } from "../src/PingService";

test("moving average of last samples", () => {
  const updates: { latencyMs: number | null; connectionStatus: string }[] = [];
  let t = 0;
  const ping = new PingService(
    () => undefined,
    (u) => updates.push(u),
    () => undefined,
    () => t,
  );

  // Simulate 5 pongs with known RTT
  for (let i = 0; i < 5; i++) {
    const nonce = `n${i}`;
    (ping as unknown as { pending: Map<string, { nonce: string; sentAt: number }> }).pending.set(
      nonce,
      { nonce, sentAt: 0 },
    );
    t = 40 + i * 10;
    ping.handlePong(nonce);
  }
  assert.equal(ping.average(), 60); // (40+50+60+70+80)/5
});

test("unknown pong discarded", () => {
  const ping = new PingService(
    () => undefined,
    () => undefined,
    () => undefined,
    () => 0,
  );
  ping.handlePong("nope");
  assert.equal(ping.average(), null);
});

test("three timeouts → offline", () => {
  const updates: string[] = [];
  let t = 0;
  const sent: string[] = [];
  const ping = new PingService(
    (p) => sent.push(p.nonce),
    (u) => updates.push(u.connectionStatus),
    () => undefined,
    () => t,
  );

  // First tick sends ping
  ping.tick();
  assert.equal(sent.length, 1);
  t = 9_000;
  ping.tick(); // timeout 1 + new ping
  t = 18_000;
  ping.tick(); // timeout 2
  t = 27_000;
  ping.tick(); // timeout 3 → offline
  assert.ok(updates.includes("offline"));
});
