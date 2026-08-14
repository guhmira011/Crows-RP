/**
 * Gamemode Crows RP — HudService + Monster Encounter PoC.
 * Carregado pelo SkyMP a partir de build/dist/server/gamemode.js
 * (arquivo e copiado para /tmp; requires devem ser absolutos).
 *
 * Fonte versionada: integration/skymp-ui/gamemode/crows-rp-gamemode.js
 * Monsters: integration/crows-monsters/ (sem alteração em upstream/skymp)
 */
(function crowsRpGamemode() {
  const path = require("path");
  const fs = require("fs");

  function resolveHudModule() {
    const envPath = process.env.CROWS_UI_SERVER_ENTRY;
    if (envPath && fs.existsSync(envPath)) return envPath;

    const candidates = [];
    // process.cwd() tipicamente = .../upstream/skymp/build/dist/server
    const cwd = process.cwd();
    candidates.push(
      path.resolve(cwd, "../../../../../integration/skymp-ui/server/dist/server/src/index.js"),
    );
    candidates.push(
      path.resolve(cwd, "../../../../integration/skymp-ui/server/dist/server/src/index.js"),
    );
    // Monorepo root heuristic
    let dir = cwd;
    for (let i = 0; i < 8; i++) {
      const probe = path.join(dir, "integration", "skymp-ui", "server", "dist", "server", "src", "index.js");
      candidates.push(probe);
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }

    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
    return null;
  }

  function resolveMonstersAttach() {
    const envPath = process.env.CROWS_MONSTERS_ATTACH;
    if (envPath && fs.existsSync(envPath)) return envPath;

    const cwd = process.cwd();
    const candidates = [];
    let dir = cwd;
    for (let i = 0; i < 8; i++) {
      candidates.push(
        path.join(dir, "integration", "crows-monsters", "gamemode", "attach-crows-monsters.js"),
      );
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
    return null;
  }

  try {
    if (typeof mp === "undefined") {
      console.warn("[CROWS_HUD] mp global ausente — gamemode abort");
      return;
    }

    const entry = resolveHudModule();
    if (!entry) {
      console.error("[CROWS_HUD] HudService nao encontrado. Rode: npm run build em integration/skymp-ui/server");
      return;
    }

    console.log("[CROWS_HUD] loading", entry);
    const mod = require(entry);
    if (typeof mod.attachCrowsHudOffline !== "function") {
      console.error("[CROWS_HUD] attachCrowsHudOffline ausente no modulo");
      return;
    }

    mod.attachCrowsHudOffline(mp);
    console.log("[CROWS_HUD] HudService offline anexado — ping/pong ativo");
  } catch (e) {
    console.error("[CROWS_HUD] falha ao anexar HudService:", e && e.stack ? e.stack : e);
  }

  try {
    // PoC loot de cadáveres desativada (conflito Activate/SkyMP).
    // Mobs + XP permanecem via crows-monsters abaixo.
    console.log("[CROWS_LOOT] PoC desativada — WorldLootGuard nao anexado");
  } catch (e) {
    console.error("[CROWS_LOOT] falha ao anexar:", e && e.stack ? e.stack : e);
  }

  try {
    if (typeof mp === "undefined") return;
    const monstersAttach = resolveMonstersAttach();
    if (!monstersAttach) {
      console.warn(
        "[CROWS_ENCOUNTER] attach nao encontrado (opcional). Build: npm run build em integration/crows-monsters",
      );
    } else {
      require(monstersAttach)(mp);
    }
  } catch (e) {
    console.error("[CROWS_ENCOUNTER] falha ao anexar:", e && e.stack ? e.stack : e);
  }

  try {
    if (typeof mp === "undefined") return;
    const path = require("path");
    const fs = require("fs");
    let clock = null;
    let dir = process.cwd();
    for (let i = 0; i < 8; i++) {
      const probe = path.join(dir, "integration", "crows-world-clock", "attach-world-clock.js");
      if (fs.existsSync(probe)) {
        clock = probe;
        break;
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    if (!clock) {
      console.warn("[CROWS_CLOCK] attach-world-clock.js nao encontrado");
    } else {
      global.__crowsWorldClock = require(clock)(mp, {
        startHour: 22,
        timeScale: 8,
        broadcastMs: 5000,
        log: (m) => console.log(m),
      });
      console.log("[CROWS_CLOCK] WorldClock anexado");
    }
  } catch (e) {
    console.error("[CROWS_CLOCK] falha ao anexar:", e && e.stack ? e.stack : e);
  }

  try {
    if (typeof mp === "undefined") return;
    let tradeAttach = null;
    let dir = process.cwd();
    for (let i = 0; i < 8; i++) {
      const probe = path.join(dir, "integration", "crows-trade", "attach-crows-trade.js");
      if (fs.existsSync(probe)) {
        tradeAttach = probe;
        break;
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    if (!tradeAttach) {
      console.warn("[CROWS_TRADE] attach-crows-trade.js nao encontrado");
    } else {
      global.__crowsTrade = require(tradeAttach)(mp, {
        apiBase: process.env.SKYRPR_API_BASE || "http://127.0.0.1:8080",
        serviceKey: process.env.SKYRPR_SERVICE_KEY || "",
        log: (m) => console.log(`[CROWS_TRADE] ${m}`),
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
      console.log("[CROWS_TRADE] Trade bridge anexado");
    }
  } catch (e) {
    console.error("[CROWS_TRADE] falha ao anexar:", e && e.stack ? e.stack : e);
  }

  try {
    if (typeof mp === "undefined") return;
    let partyAttach = null;
    let pdir = process.cwd();
    for (let i = 0; i < 8; i++) {
      const probe = path.join(pdir, "integration", "crows-party", "attach-crows-party.js");
      if (fs.existsSync(probe)) {
        partyAttach = probe;
        break;
      }
      const parent = path.dirname(pdir);
      if (parent === pdir) break;
      pdir = parent;
    }
    if (!partyAttach) {
      console.warn("[CROWS_PARTY] attach-crows-party.js nao encontrado");
    } else {
      global.__crowsParty = require(partyAttach)(mp, {
        apiBase: process.env.SKYRPR_API_BASE || "http://127.0.0.1:8080",
        serviceKey: process.env.SKYRPR_SERVICE_KEY || "",
        log: (m) => console.log(`[CROWS_PARTY] ${m}`),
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
      console.log("[CROWS_PARTY] Party bridge anexado");
    }
  } catch (e) {
    console.error("[CROWS_PARTY] falha ao anexar:", e && e.stack ? e.stack : e);
  }
})();
