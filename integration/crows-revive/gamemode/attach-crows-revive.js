/**
 * Gamemode bootstrap — Crows RP Revive System.
 * Não modifica upstream/skymp.
 *
 * Uso:
 *   require(".../attach-crows-revive.js")(mp);
 *   // ou
 *   const { attachFromGamemode } = require(".../attach-crows-revive.js");
 *   attachFromGamemode(mp);
 */
const path = require("path");
const fs = require("fs");

function resolveModule() {
  const envPath = process.env.CROWS_REVIVE_ENTRY;
  if (envPath && fs.existsSync(envPath)) return envPath;

  const cwd = process.cwd();
  const candidates = [];

  let dir = cwd;
  for (let i = 0; i < 8; i++) {
    candidates.push(path.join(dir, "integration", "crows-revive", "dist", "src", "index.js"));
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
      console.warn("[CROWS_REVIVE] mp global ausente — abort");
      return null;
    }

    const entry = resolveModule();
    if (!entry) {
      console.error(
        "[CROWS_REVIVE] modulo nao encontrado. Rode: npm run build em integration/crows-revive",
      );
      return null;
    }

    console.log("[CROWS_REVIVE] loading", entry);
    const mod = require(entry);
    if (typeof mod.attachCrowsRevive !== "function") {
      console.error("[CROWS_REVIVE] attachCrowsRevive ausente");
      return null;
    }

    // Config ajustável sem mexer em código — útil para calibrar animações/tempos
    // in-game. Qualquer env ausente cai no default do módulo (ver src/types.ts).
    const envConfig = {};
    if (process.env.CROWS_REVIVE_DOWNED_ANIM) envConfig.downedAnimEvent = process.env.CROWS_REVIVE_DOWNED_ANIM;
    if (process.env.CROWS_REVIVE_REVIVE_ANIM) envConfig.reviveAnimEvent = process.env.CROWS_REVIVE_REVIVE_ANIM;
    // Eventos de animação do REANIMADOR (jogador2). Defaults já batem com o
    // que foi testado no jogo: IdleWarmHandsCrouched / IdleStop_Loose.
    if (process.env.CROWS_REVIVE_REVIVER_START_ANIM) {
      envConfig.reviverStartAnimEvent = process.env.CROWS_REVIVE_REVIVER_START_ANIM;
    }
    if (process.env.CROWS_REVIVE_REVIVER_STOP_ANIM) {
      envConfig.reviverStopAnimEvent = process.env.CROWS_REVIVE_REVIVER_STOP_ANIM;
    }
    // Vida do downed (tipo knocked-down): começa em downedStartFraction (60%
    // default), desce downedDecayPerSecond por segundo (1%/seg default — dá
    // ~60s até bater no piso de novo sem ajuda) + dano extra levado enquanto
    // caído. Ao bater no piso (downedHealthFraction, 1% default) de novo,
    // morte de verdade.
    if (process.env.CROWS_REVIVE_DOWNED_START_FRACTION) {
      envConfig.downedStartFraction = Number(process.env.CROWS_REVIVE_DOWNED_START_FRACTION);
    }
    if (process.env.CROWS_REVIVE_DOWNED_DECAY_PER_SECOND) {
      envConfig.downedDecayPerSecond = Number(process.env.CROWS_REVIVE_DOWNED_DECAY_PER_SECOND);
    }
    if (process.env.CROWS_REVIVE_HOLD_SECONDS) {
      envConfig.reviveHoldSeconds = Number(process.env.CROWS_REVIVE_HOLD_SECONDS);
    }
    if (process.env.CROWS_REVIVE_HEALTH_FRACTION) {
      envConfig.reviveHealthFraction = Number(process.env.CROWS_REVIVE_HEALTH_FRACTION);
    }
    if (process.env.CROWS_REVIVE_DOWNED_HEALTH_FRACTION) {
      envConfig.downedHealthFraction = Number(process.env.CROWS_REVIVE_DOWNED_HEALTH_FRACTION);
    }
    if (process.env.CROWS_REVIVE_POLL_INTERVAL_MS) {
      envConfig.pollIntervalMs = Number(process.env.CROWS_REVIVE_POLL_INTERVAL_MS);
    }

    const service = mod.attachCrowsRevive({
      mp,
      config: envConfig,
      log: (m) => console.log(`[CROWS_REVIVE] ${m}`),
      resolveCharacterId: (userId) => {
        try {
          const auth = global.__crowsAuth;
          const binding = auth && auth.registry && auth.registry.get
            ? auth.registry.get(userId)
            : null;
          return binding && binding.characterId ? String(binding.characterId) : undefined;
        } catch {
          return undefined;
        }
      },
      notify: (n) => {
        try {
          if (typeof mp.getUserByActor !== "function" || typeof mp.sendCustomPacket !== "function") return;
          const userId = mp.getUserByActor(n.actorId);
          // 0xffff (65535) e' o sentinela "sem usuario" do SkyMP - existe
          // numericamente mas nao e' um jogador real (ex: mobs). Exclude-o.
          const validUser = typeof userId === "number" && userId >= 0 && userId !== 0xffff;
          if (!validUser) return;

          // Overlay de sangue no cliente (revive:downed:update / revive:cleared).
          // A CHAVE tem que ser "customPacketType" - e' o que o dispatcher do
          // client (integration/skymp-ui/client/src/index.ts) usa pra rotear;
          // um "type" solto (usado numa versao anterior) nunca era lido por
          // ninguem. Não precisamos empurrar a barra de HP (HudVitalsUpdate) —
          // o client já faz poll nativo do HP real do ator local e reflete
          // sozinho (ver HudController.pollHealth), e percentages.health É o
          // HP real durante o downed, então já aparece certinho sem ajuda.
          if (n.event === "revive_downed" || n.event === "revive_life_update") {
            mp.sendCustomPacket(
              userId,
              JSON.stringify({
                customPacketType: "revive:downed:update",
                lifeRemaining: n.lifeRemaining,
                lifeMax: n.lifeMax,
              }),
            );
          } else if (n.event === "revive_completed" || n.event === "revive_bleedout_death") {
            mp.sendCustomPacket(userId, JSON.stringify({ customPacketType: "revive:cleared" }));
          }
        } catch (e) {
          console.error("[CROWS_REVIVE] falha ao notificar cliente:", e && e.stack ? e.stack : e);
        }
      },
    });

    console.log("[CROWS_REVIVE] Revive System anexado");
    return service;
  } catch (e) {
    console.error("[CROWS_REVIVE] falha ao anexar:", e && e.stack ? e.stack : e);
    return null;
  }
}

module.exports = attachFromGamemode;
module.exports.attachFromGamemode = attachFromGamemode;
