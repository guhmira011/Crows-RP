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
    log,
  });
}

module.exports = attachCrowsLootGamemode;
module.exports.attachCrowsLootGamemode = attachCrowsLootGamemode;
