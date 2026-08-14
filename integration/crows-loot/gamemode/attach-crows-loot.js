/**
 * Attach Crows Loot Guard ao gamemode SkyMP.
 * Resolve dist compilado; não altera upstream.
 */
"use strict";

const path = require("path");
const fs = require("fs");

function resolveEntry() {
  const envPath = process.env.CROWS_LOOT_ENTRY;
  if (envPath && fs.existsSync(envPath)) return envPath;

  const candidates = [
    path.join(__dirname, "..", "dist", "src", "index.js"),
    path.join(__dirname, "dist", "src", "index.js"),
    "/work/crows-loot/dist/src/index.js",
  ];

  const cwd = process.cwd();
  let dir = cwd;
  for (let i = 0; i < 8; i++) {
    candidates.push(path.join(dir, "integration", "crows-loot", "dist", "src", "index.js"));
    candidates.push(path.join(dir, "crows-loot", "dist", "src", "index.js"));
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function attachCrowsLootGamemode(mp, opts) {
  const options = opts || {};
  const log = options.log || ((m) => console.log(`[CROWS_LOOT] ${m}`));
  const entry = resolveEntry();
  if (!entry) {
    log("dist não encontrado — rode npm run build em integration/crows-loot");
    return { stop() {} };
  }

  const mod = require(entry);
  if (typeof mod.attachCrowsLoot !== "function") {
    log("attachCrowsLoot ausente no módulo");
    return { stop() {} };
  }

  const apiBase = String(options.apiBase || process.env.SKYRPR_API_BASE || "").replace(/\/$/, "");
  const serviceKey = String(options.serviceKey || process.env.SKYRPR_SERVICE_KEY || "");
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  let inventoryBackend = options.inventoryBackend || null;
  if (!inventoryBackend && apiBase && serviceKey && typeof fetchImpl === "function") {
    inventoryBackend = {
      async takeContainer(payload) {
        try {
          const res = await fetchImpl(`${apiBase}/internal/v1/game/inventory/container-take`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Service-Key": serviceKey,
            },
            body: JSON.stringify({
              characterId: payload.characterId,
              profileId: payload.profileId,
              containerId: String(payload.containerId),
              dungeonId: payload.dungeonId,
              generation: payload.generation,
              dungeonState: payload.dungeonState,
              baseId: payload.baseId,
              count: payload.count,
              idempotencyKey: payload.idempotencyKey,
            }),
          });
          const data = await res.json();
          return data;
        } catch (_) {
          return null;
        }
      },
    };
  }

  return mod.attachCrowsLoot({
    mp,
    configPath: options.configPath,
    policy: options.policy,
    getHud: options.getHud || (() => global.__crowsHud || null),
    getDungeonLootAccess:
      options.getDungeonLootAccess ||
      (() => {
        try {
          return (global.__crowsDungeons && global.__crowsDungeons.lootAccess) || null;
        } catch (_) {
          return null;
        }
      }),
    inventoryBackend,
    resolveCharacterId:
      options.resolveCharacterId ||
      ((actorId) => {
        try {
          const userId = mp.getUserByActor && mp.getUserByActor(actorId);
          const auth = global.__crowsAuth;
          if (auth && typeof auth.getCharacterId === "function" && userId != null) {
            return auth.getCharacterId(userId);
          }
        } catch (_) {}
        return undefined;
      }),
    log,
  });
}

module.exports = attachCrowsLootGamemode;
module.exports.attachCrowsLootGamemode = attachCrowsLootGamemode;
