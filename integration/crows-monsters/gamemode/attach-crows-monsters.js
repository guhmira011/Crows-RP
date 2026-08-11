/**
 * Gamemode bootstrap — Monster Encounter PoC (Crows RP).
 * Não modifica upstream/skymp.
 *
 * Uso:
 *   require(".../attach-crows-monsters.js")(mp);
 *   // ou
 *   const { attachFromGamemode } = require(".../attach-crows-monsters.js");
 *   attachFromGamemode(mp);
 */
const path = require("path");
const fs = require("fs");

function resolveModule() {
  const envPath = process.env.CROWS_MONSTERS_ENTRY;
  if (envPath && fs.existsSync(envPath)) return envPath;

  const cwd = process.cwd();
  const candidates = [];
  candidates.push(
    path.resolve(cwd, "../../../../../integration/crows-monsters/dist/src/index.js"),
  );
  candidates.push(
    path.resolve(cwd, "../../../../integration/crows-monsters/dist/src/index.js"),
  );

  let dir = cwd;
  for (let i = 0; i < 8; i++) {
    candidates.push(
      path.join(dir, "integration", "crows-monsters", "dist", "src", "index.js"),
    );
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  // Relative to this file: gamemode/ -> package root -> dist
  candidates.push(path.resolve(__dirname, "../dist/src/index.js"));

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function attachFromGamemode(mpRef) {
  try {
    const mp = mpRef || (typeof global !== "undefined" && global.mp) || null;
    if (!mp) {
      console.warn("[CROWS_ENCOUNTER] mp global ausente — abort");
      return null;
    }

    const entry = resolveModule();
    if (!entry) {
      console.error(
        "[CROWS_ENCOUNTER] modulo nao encontrado. Rode: npm run build em integration/crows-monsters",
      );
      return null;
    }

    console.log("[CROWS_ENCOUNTER] loading", entry);
    const mod = require(entry);
    if (typeof mod.attachCrowsMonsters !== "function") {
      console.error("[CROWS_ENCOUNTER] attachCrowsMonsters ausente");
      return null;
    }

    const service = mod.attachCrowsMonsters({
      mp,
      log: (m) => console.log(m),
      apiBase: process.env.SKYRPR_API_BASE,
      serviceKey: process.env.SKYRPR_SERVICE_KEY,
      resolveCharacterId: (userId) => {
        try {
          const auth = global.__crowsAuth;
          const binding = auth && auth.registry && auth.registry.get
            ? auth.registry.get(userId)
            : null;
          return binding && binding.characterId ? String(binding.characterId) : undefined;
        } catch (_) {
          return undefined;
        }
      },
    });
    global.__crowsMonsters = service;
    console.log("[CROWS_ENCOUNTER] MonsterEncounterService anexado — Whiterun encounters + VanillaNpcObserver (npcEnabled interiors)");
    return service;
  } catch (e) {
    console.error("[CROWS_ENCOUNTER] falha:", e && e.stack ? e.stack : e);
    return null;
  }
}

module.exports = attachFromGamemode;
module.exports.attachFromGamemode = attachFromGamemode;
