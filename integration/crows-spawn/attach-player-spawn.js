/**
 * Garante que o spawn pós-morte do jogador seja o mesmo do startPoints (player novo).
 *
 * SkyMP createActor usa startPoints só na posição inicial; ChangeForm.spawnPoint
 * fica no default [133857,-61130,14662]. Na morte, GetSpawnPoint() usa esse campo.
 *
 * Uso no gamemode:
 *   const { attachPlayerSpawn } = require("/work/crows-spawn/attach-player-spawn.js");
 *   attachPlayerSpawn(mp);
 */
"use strict";

const DEFAULT_SPAWN = {
  cellOrWorldDesc: "3c:Skyrim.esm",
  pos: [15232, -8337, -4128],
  rot: [0, 0, 178],
};

function nearlyEqual(a, b, eps) {
  return Math.abs(Number(a) - Number(b)) <= eps;
}

function sameSpawn(current, expected) {
  if (!current || !expected) return false;
  const pos = current.pos;
  const rot = current.rot;
  if (!Array.isArray(pos) || pos.length < 3) return false;
  if (!nearlyEqual(pos[0], expected.pos[0], 0.5)) return false;
  if (!nearlyEqual(pos[1], expected.pos[1], 0.5)) return false;
  if (!nearlyEqual(pos[2], expected.pos[2], 0.5)) return false;
  if (Array.isArray(rot) && rot.length >= 3) {
    if (!nearlyEqual(rot[2], expected.rot[2], 0.5)) return false;
  }
  const cell = String(current.cellOrWorldDesc || "");
  const want = String(expected.cellOrWorldDesc || "");
  // aceita "3c:Skyrim.esm" ou variantes com 0x3c
  if (cell && want && cell !== want) {
    const cellNorm = cell.toLowerCase().replace(/^0x/, "");
    const wantNorm = want.toLowerCase().replace(/^0x/, "");
    if (!cellNorm.startsWith("3c") || !wantNorm.startsWith("3c")) return false;
  }
  return true;
}

function resolveSpawnFromSettings(fs, settingsPath, fallback) {
  try {
    if (!fs || !settingsPath) return fallback;
    const raw = fs.readFileSync(settingsPath, "utf8");
    const data = JSON.parse(raw);
    const sp = Array.isArray(data.startPoints) && data.startPoints[0] ? data.startPoints[0] : null;
    if (!sp || !Array.isArray(sp.pos) || sp.pos.length < 3) return fallback;
    const world = sp.worldOrCell || sp.cellOrWorldDesc || "3c:Skyrim.esm";
    let cellOrWorldDesc = String(world);
    if (/^0x[0-9a-f]+$/i.test(cellOrWorldDesc)) {
      cellOrWorldDesc = `${parseInt(cellOrWorldDesc, 16).toString(16)}:Skyrim.esm`;
    } else if (/^[0-9a-f]+$/i.test(cellOrWorldDesc) && !cellOrWorldDesc.includes(":")) {
      cellOrWorldDesc = `${cellOrWorldDesc}:Skyrim.esm`;
    }
    return {
      cellOrWorldDesc,
      pos: [Number(sp.pos[0]), Number(sp.pos[1]), Number(sp.pos[2])],
      rot: [0, 0, Number(sp.angleZ != null ? sp.angleZ : 178)],
    };
  } catch (_) {
    return fallback;
  }
}

function attachPlayerSpawn(mp, options) {
  const opts = options || {};
  const log = opts.log || ((m) => console.log(`[CROWS_SPAWN] ${m}`));
  let fs = null;
  try {
    fs = require("fs");
  } catch (_) {
    fs = null;
  }
  const settingsPath = opts.settingsPath || "/work/server-settings.json";
  const spawn = resolveSpawnFromSettings(fs, settingsPath, opts.spawnPoint || DEFAULT_SPAWN);

  function applyToActor(actorId, reason) {
    const id = Number(actorId);
    if (!id || id < 0xff000000) return false;
    if (!mp || typeof mp.set !== "function") return false;
    try {
      const current = typeof mp.get === "function" ? mp.get(id, "spawnPoint") : null;
      if (sameSpawn(current, spawn)) return false;
      mp.set(id, "spawnPoint", spawn);
      log(
        `actor=0x${id.toString(16)} spawnPoint set pos=[${spawn.pos.join(",")}] cell=${spawn.cellOrWorldDesc} via=${reason}`,
      );
      return true;
    } catch (e) {
      log(`actor=0x${id.toString(16)} spawnPoint FAIL via=${reason}: ${e && e.message ? e.message : e}`);
      return false;
    }
  }

  function applyToUser(userId, reason) {
    const uid = Number(userId);
    if (!Number.isFinite(uid) || uid < 0) return;
    try {
      const actorId = mp.getUserActor ? mp.getUserActor(uid) : 0;
      if (actorId) applyToActor(actorId, reason || `user=${uid}`);
    } catch (e) {
      log(`user=${uid} resolve actor FAIL: ${e && e.message ? e.message : e}`);
    }
  }

  function syncOnline(reason) {
    if (!mp.get) return;
    try {
      const online = mp.get(0, "onlinePlayers");
      if (!Array.isArray(online)) return;
      let n = 0;
      for (const actorId of online) {
        if (applyToActor(actorId, reason || "onlinePlayers")) n += 1;
      }
      if (n > 0) log(`synced ${n} online actor spawnPoint(s)`);
    } catch (_) {
      // ignore
    }
  }

  if (mp.on) {
    mp.on("connect", (userId) => {
      // spawn.ts pode criar o actor logo apos o connect/spawnAllowed
      setTimeout(() => applyToUser(userId, "connect+100ms"), 100);
      setTimeout(() => applyToUser(userId, "connect+1500ms"), 1500);
    });
    // Nem todo build expoe spawnAllowed no mp.on; se existir, aproveita.
    try {
      mp.on("spawnAllowed", (userId) => {
        setTimeout(() => applyToUser(userId, "spawnAllowed+200ms"), 200);
        setTimeout(() => applyToUser(userId, "spawnAllowed+2000ms"), 2000);
      });
    } catch (_) {
      // ignore
    }
  }

  // Boot + periodico leve (cobre race menu / create atrasado)
  setTimeout(() => syncOnline("boot"), 1000);
  setInterval(() => syncOnline("tick"), 15000);

  log(
    `attached death/new spawn=${JSON.stringify(spawn.pos)} cell=${spawn.cellOrWorldDesc} angleZ=${spawn.rot[2]}`,
  );
  return { spawn, applyToActor, applyToUser, syncOnline };
}

module.exports = { attachPlayerSpawn, DEFAULT_SPAWN };
