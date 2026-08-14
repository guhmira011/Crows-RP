/**
 * Attach Crows Global Dungeons ao gamemode SkyMP.
 */
"use strict";

const path = require("path");
const fs = require("fs");

function resolveEntry() {
  const envPath = process.env.CROWS_DUNGEONS_ENTRY;
  if (envPath && fs.existsSync(envPath)) return envPath;

  const candidates = [
    path.join(__dirname, "..", "dist", "src", "index.js"),
    path.join(__dirname, "dist", "src", "index.js"),
    "/work/crows-dungeons/dist/src/index.js",
  ];

  let dir = process.cwd();
  for (let i = 0; i < 8; i++) {
    candidates.push(
      path.join(dir, "integration", "crows-dungeons", "dist", "src", "index.js"),
    );
    candidates.push(path.join(dir, "crows-dungeons", "dist", "src", "index.js"));
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function attachCrowsDungeonsGamemode(mp, opts) {
  const options = opts || {};
  const log = options.log || ((m) => console.log(`[CROWS_DUNGEON] ${m}`));
  const entry = resolveEntry();
  if (!entry) {
    log("dist não encontrado — rode npm run build em integration/crows-dungeons");
    return { stop() {}, lootAccess: null };
  }

  const mod = require(entry);
  if (typeof mod.attachCrowsDungeons !== "function") {
    log("attachCrowsDungeons ausente no módulo");
    return { stop() {}, lootAccess: null };
  }

  // CombatApi / character resolve from crows-monsters / auth / HTTP env.
  let combatApi = options.combatApi || null;
  let resolveCharacterId = options.resolveCharacterId;
  try {
    const monsters = global.__crowsMonsters;
    if (!combatApi && monsters && monsters.combatApi) {
      combatApi = monsters.combatApi;
    }
    if (!resolveCharacterId && typeof options.getCharacterId === "function") {
      resolveCharacterId = options.getCharacterId;
    }
    if (!resolveCharacterId) {
      resolveCharacterId = (userId) => {
        try {
          const auth = global.__crowsAuth;
          if (auth && typeof auth.getCharacterId === "function") {
            const id = auth.getCharacterId(userId);
            if (id) return String(id);
          }
          const binding =
            auth && auth.registry && auth.registry.get ? auth.registry.get(userId) : null;
          return binding && binding.characterId ? String(binding.characterId) : undefined;
        } catch {
          return undefined;
        }
      };
    }
  } catch {
    // ignore
  }

  if (!combatApi) {
    try {
      const { createHttpCombatApi } = require("/work/crows-monsters/dist/src/CombatApi.js");
      const apiBase = options.apiBase || process.env.SKYRPR_API_BASE || "http://backend:8080";
      const serviceKey = options.serviceKey || process.env.SKYRPR_SERVICE_KEY || "";
      if (typeof createHttpCombatApi === "function" && apiBase && serviceKey) {
        combatApi = createHttpCombatApi({ apiBase, serviceKey, log });
      }
    } catch (e) {
      log("dungeon combat api fallback failed: " + (e && e.message));
    }
  }
  log(JSON.stringify({ event: "dungeon_combat_api", enabled: !!combatApi }));

  return mod.attachCrowsDungeons({
    mp,
    configPath: options.configPath,
    configRoot: options.configRoot || "/work/crows-dungeons",
    catalogPath: options.catalogPath,
    presetsDir: options.presetsDir,
    templatesPath: options.templatesPath,
    apiBase: options.apiBase || process.env.SKYRPR_API_BASE || "",
    serviceKey: options.serviceKey || process.env.SKYRPR_SERVICE_KEY || "",
    combatApi,
    resolveCharacterId,
    log,
    installHooks: options.installHooks,
    autoStartTicker: options.autoStartTicker,
  });
}

module.exports = attachCrowsDungeonsGamemode;
module.exports.attachCrowsDungeonsGamemode = attachCrowsDungeonsGamemode;
