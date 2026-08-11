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
})();
