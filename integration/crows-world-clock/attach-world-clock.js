/**
 * Relógio autoritativo do mundo Crows RP.
 * Broadcast TimeSync via customPacket; clientes aplicam a mesma hora.
 *
 * Uso no gamemode:
 *   require("/work/crows-world-clock/attach-world-clock.js")(mp, { startHour: 22 });
 */
"use strict";

function clampHour(h) {
  let x = Number(h) % 24;
  if (x < 0) x += 24;
  return x;
}

/**
 * @param {object} mp SkyMP mp API
 * @param {object} [opts]
 */
function attachWorldClock(mp, opts) {
  const options = opts || {};
  const log = options.log || ((m) => console.log(`[CROWS_CLOCK] ${m}`));
  const startHour = clampHour(typeof options.startHour === "number" ? options.startHour : 23);
  let timeScale = typeof options.timeScale === "number" ? options.timeScale : 8;
  const broadcastMs = typeof options.broadcastMs === "number" ? options.broadcastMs : 5000;

  /** @type {Set<number>} */
  const onlineUsers = new Set();
  let gameHour = startHour;
  let gameDay = 17;
  let gameMonth = 7;
  let gameYear = 201;
  let lastTickMs = Date.now();
  let timer = null;

  function snapshot() {
    return {
      customPacketType: "TimeSync",
      serverNowMs: Date.now(),
      gameHour,
      gameDay,
      gameMonth,
      gameYear,
      timeScale,
    };
  }

  function resolveUserIds() {
    const ids = new Set(onlineUsers);
    try {
      const actors = mp.get(0, "onlinePlayers") || [];
      for (const actorId of actors) {
        if (!actorId) continue;
        if (typeof mp.getUserByActor === "function") {
          const uid = mp.getUserByActor(actorId);
          if (Number.isFinite(uid) && uid >= 0) ids.add(uid);
        }
      }
    } catch (_e) {
      /* ignore */
    }
    return ids;
  }

  function sendTo(userId) {
    try {
      mp.sendCustomPacket(userId, JSON.stringify(snapshot()));
    } catch (e) {
      log(`send fail userId=${userId}: ${e && e.message ? e.message : e}`);
    }
  }

  function broadcast() {
    for (const id of resolveUserIds()) sendTo(id);
  }

  function tick() {
    const now = Date.now();
    const dtMs = Math.max(0, now - lastTickMs);
    lastTickMs = now;
    const dtGameHours = (dtMs / 3600000) * timeScale;
    const before = gameHour;
    gameHour = clampHour(gameHour + dtGameHours);
    if (before > 20 && gameHour < 4) {
      // cruzou meia-noite
      gameDay += 1;
    }
    broadcast();
  }

  if (typeof mp.on === "function") {
    mp.on("connect", (userId) => {
      const id = Number(userId);
      if (!Number.isFinite(id)) return;
      onlineUsers.add(id);
      setTimeout(() => sendTo(id), 1500);
      setTimeout(() => sendTo(id), 4000);
      log(`connect userId=${id} gameHour=${gameHour.toFixed(2)}`);
    });
    mp.on("disconnect", (userId) => {
      onlineUsers.delete(Number(userId));
    });
  }

  timer = setInterval(tick, broadcastMs);
  if (timer && typeof timer.unref === "function") timer.unref();

  log(`WorldClock ativo startHour=${startHour} timeScale=${timeScale} broadcastMs=${broadcastMs}`);

  return {
    getState: () => snapshot(),
    setHour(h) {
      gameHour = clampHour(h);
      broadcast();
      log(`setHour ${gameHour}`);
    },
    setTimeScale(ts) {
      timeScale = Number(ts) || 0;
      broadcast();
      log(`setTimeScale ${timeScale}`);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

module.exports = attachWorldClock;
module.exports.attachWorldClock = attachWorldClock;
