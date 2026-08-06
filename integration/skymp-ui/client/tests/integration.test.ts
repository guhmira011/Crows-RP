import assert from "node:assert/strict";
import test from "node:test";
import { HudService } from "../../server/src/HudService";
import { UiEventBus } from "../src/UiEventBus";
import { NetworkUiBridge } from "../src/NetworkUiBridge";
import { PingService } from "../src/PingService";
import type { SessionBinding } from "../../server/src/HudService";

/**
 * Integração mockada: UI ready → request → hud:init → economy → ping → disconnect.
 */
test("integration flow hud + ping + disconnect", async () => {
  const uiEvents: { event: string; payload: unknown }[] = [];
  const serverSent: string[] = [];

  const sessions = new Map<number, SessionBinding>([
    [
      7,
      {
        accountId: "acc",
        characterId: "char",
        profileId: 42,
        characterName: "Lucas Magno",
      },
    ],
  ]);

  const hudService = new HudService({
    svr: {
      sendCustomPacket: (_uid, json) => serverSent.push(json),
    },
    sessions: { get: (id) => sessions.get(id) },
    log: () => undefined,
  });

  const bus = new UiEventBus({ log: () => undefined });
  const bridge = new NetworkUiBridge(
    {
      executeJavaScript: (src) => {
        const m = src.match(/__crowsUi\.emit\("([^"]+)",(.*)\);/);
        if (m) {
          uiEvents.push({ event: m[1], payload: JSON.parse(m[2]) });
        }
      },
      setVisible: () => undefined,
      isVisible: () => true,
    },
    bus,
    () => undefined,
  );

  // 1-2 UI ready
  bus.emit("ui:ready", null);

  // 3-4 client requests state → server init
  await hudService.sendInitialHudState(7);
  const initPkt = JSON.parse(serverSent[0]);
  bridge.emitToUi("hud:init", {
    characterId: initPkt.characterId,
    characterName: initPkt.characterName,
    level: initPkt.level,
    profession: initPkt.profession,
    faction: initPkt.faction,
    gold: initPkt.gold,
    health: initPkt.health,
    maxHealth: initPkt.maxHealth,
    hunger: initPkt.hunger,
    latencyMs: initPkt.latencyMs,
    connectionStatus: initPkt.connectionStatus,
  });

  assert.equal(uiEvents[0].event, "hud:init");
  assert.equal((uiEvents[0].payload as { characterName: string }).characterName, "Lucas Magno");
  assert.equal((uiEvents[0].payload as { level: number }).level, 1);

  // 6-7 economy incremental
  hudService.updateEconomy(7, { gold: 1350 });
  const eco = JSON.parse(serverSent[1]);
  bridge.emitToUi("hud:economy:update", { gold: eco.gold });
  assert.equal(uiEvents[1].event, "hud:economy:update");
  assert.equal((uiEvents[1].payload as { gold: number }).gold, 1350);

  // 8-9 ping
  let t = 100;
  const ping = new PingService(
    (p) => {
      void hudService.onCustomPacket(
        7,
        JSON.stringify({ customPacketType: "hud:ping", ...p }),
      );
    },
    (u) => bridge.emitToUi("hud:connection:update", u),
    () => undefined,
    () => t,
  );
  ping.tick();
  const pong = JSON.parse(serverSent[2]);
  assert.equal(pong.customPacketType, "hud:pong");
  t = 142;
  ping.handlePong(pong.nonce);
  assert.ok(uiEvents.some((e) => e.event === "hud:connection:update"));

  // 10 disconnect
  bridge.emitToUi("hud:connection:update", {
    latencyMs: null,
    connectionStatus: "offline",
  });
  const last = uiEvents[uiEvents.length - 1];
  assert.equal((last.payload as { connectionStatus: string }).connectionStatus, "offline");

  // 11 reconnect → new init
  await hudService.sendInitialHudState(7);
  const reinit = JSON.parse(serverSent[serverSent.length - 1]);
  assert.equal(reinit.customPacketType, "hud:init");
});
