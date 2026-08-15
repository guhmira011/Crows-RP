#!/usr/bin/env bash
# Monta /opt/crows-rp/persistent/skymp-work a partir do artefato em cache + templates do repo.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/production-common.sh
source "${SCRIPT_DIR}/lib/production-common.sh"

REPO_ROOT="${1:-}"
if [[ -z "$REPO_ROOT" ]]; then
  REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
fi

load_versions_env "${REPO_ROOT}/deploy/versions.env"
load_env_production 2>/dev/null || true

ART="$(artifact_dir_for_commit)"
[[ -f "${ART}/manifest.json" ]] || die "Artefato ausente: $ART — rode ./scripts/build-skymp-linux.sh"

WORK="${SKYMP_WORK_DIR:-$SKYMP_WORK}"
mkdir -p "$WORK"
log "Preparando runtime SkyMP em $WORK"

# Preserva world/ e logs/ (save do servidor) — nunca apagar no rsync
rsync -a --delete \
  --exclude node_modules \
  --exclude logs \
  --exclude world \
  --exclude data \
  --exclude 'server-settings.json*' \
  --exclude gamemode.js \
  --exclude skymp-auth \
  --exclude crows-monsters \
  --exclude crows-dungeons \
  --exclude crows-world-clock \
  --exclude crows-inventory \
  --exclude crows-loot \
  --exclude crows-spawn \
  --exclude crows-trade \
  --exclude crows-revive \
  --exclude skymp-ui-server \
  "${ART}/" "${WORK}/"

# SkyMP precisa escrever data/manifest.json no boot e ler data/scripts
mkdir -p "${WORK}/data" "${WORK}/logs"
if [[ -d "${ART}/data" ]]; then
  rsync -a "${ART}/data/" "${WORK}/data/"
else
  # fallback: dist baixado do SkyMP (build/cache incompleto)
  FALLBACK_DATA="$(ls -d "${CROWS_ROOT}/downloads"/skymp-*/dist/server/data 2>/dev/null | head -1 || true)"
  if [[ -n "$FALLBACK_DATA" && -d "$FALLBACK_DATA" ]]; then
    warn "Artefato sem data/ — restaurando de $FALLBACK_DATA"
    rsync -a "${FALLBACK_DATA}/" "${WORK}/data/"
    mkdir -p "${ART}/data"
    rsync -a "${FALLBACK_DATA}/" "${ART}/data/"
  else
    warn "data/scripts ausente no artefato e sem fallback em downloads/"
  fi
fi
[[ -d "${WORK}/data/scripts" ]] || warn "data/scripts ainda ausente em $WORK — SkyMP pode falhar no boot"

TPL="${REPO_ROOT}/docker/skymp-server"
cp -a "${TPL}/run.sh" "${WORK}/run.sh"
sed -i 's/\r$//' "${WORK}/run.sh" || true
chmod +x "${WORK}/run.sh"

# Merge settings: template produção + valores runtime/env
python3 - <<PY
import json, os
from pathlib import Path

work = Path("${WORK}")
tpl = Path("${TPL}") / "server-settings.production.json"
out = work / "server-settings.json"
prev = {}
if out.exists():
    try:
        prev = json.loads(out.read_text(encoding="utf-8"))
    except Exception:
        prev = {}

data = json.loads(tpl.read_text(encoding="utf-8"))
data["masterKey"] = os.environ.get("GAME_SERVER_ID", data.get("masterKey", "crows-rp-1"))
data["port"] = int(os.environ.get("GAME_SERVER_PORT", data.get("port", 4000)))
data["name"] = os.environ.get("GAME_SERVER_NAME", data.get("name", "Crows RP"))
# preserva override local de dano se template nao trouxer
if prev.get("damageMultFormulaSettings") and not data.get("damageMultFormulaSettings"):
    data["damageMultFormulaSettings"] = prev["damageMultFormulaSettings"]
# startPoints do template e obrigatorio
if not data.get("startPoints"):
    raise SystemExit("startPoints ausente em server-settings.production.json")
out.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
print("startPoints", data.get("startPoints"))
PY

build_npm_pkg() {
  local dir="$1"
  [[ -d "$dir" ]] || return 1
  if [[ ! -d "${dir}/node_modules" ]]; then
    (cd "$dir" && npm install)
  fi
  if [[ -f "${dir}/package.json" ]] && grep -q '"build"' "${dir}/package.json"; then
    (cd "$dir" && npm run build)
  fi
  return 0
}

# skymp-auth
AUTH_SRC="${REPO_ROOT}/integration/skymp-auth"
if [[ -d "$AUTH_SRC" ]]; then
  build_npm_pkg "$AUTH_SRC" || true
  if [[ -f "${AUTH_SRC}/dist/index.js" ]]; then
    mkdir -p "${WORK}/skymp-auth"
    rsync -a "${AUTH_SRC}/dist/" "${WORK}/skymp-auth/"
  elif [[ -f "${AUTH_SRC}/dist/src/index.js" ]]; then
    mkdir -p "${WORK}/skymp-auth"
    rsync -a "${AUTH_SRC}/dist/" "${WORK}/skymp-auth/"
  else
    warn "skymp-auth dist ausente"
  fi
fi

# crows-monsters
MON_SRC="${REPO_ROOT}/integration/crows-monsters"
if [[ -d "$MON_SRC" ]]; then
  build_npm_pkg "$MON_SRC" || true
  if [[ -f "${MON_SRC}/dist/src/index.js" ]]; then
    mkdir -p "${WORK}/crows-monsters/dist" "${WORK}/crows-monsters/config"
    rsync -a "${MON_SRC}/dist/" "${WORK}/crows-monsters/dist/"
    rsync -a "${MON_SRC}/config/" "${WORK}/crows-monsters/config/"
    log "crows-monsters copiado"
  else
    warn "crows-monsters dist ausente — rode npm run build em integration/crows-monsters"
  fi
fi

# world clock
CLOCK_SRC="${REPO_ROOT}/integration/crows-world-clock/attach-world-clock.js"
if [[ -f "$CLOCK_SRC" ]]; then
  mkdir -p "${WORK}/crows-world-clock"
  cp -a "$CLOCK_SRC" "${WORK}/crows-world-clock/attach-world-clock.js"
fi

# inventory bridge
INV_SRC="${REPO_ROOT}/integration/crows-inventory/attach-inventory.js"
if [[ -f "$INV_SRC" ]]; then
  mkdir -p "${WORK}/crows-inventory"
  cp -a "$INV_SRC" "${WORK}/crows-inventory/attach-inventory.js"
fi

# player trade (autoridade = backend)
TRADE_SRC="${REPO_ROOT}/integration/crows-trade/attach-crows-trade.js"
if [[ -f "$TRADE_SRC" ]]; then
  mkdir -p "${WORK}/crows-trade"
  cp -a "$TRADE_SRC" "${WORK}/crows-trade/attach-crows-trade.js"
  log "crows-trade copiado"
fi

# revive system (downed/bleedout)
REVIVE_ROOT="${REPO_ROOT}/integration/crows-revive"
if [[ -f "${REVIVE_ROOT}/gamemode/attach-crows-revive.js" ]]; then
  build_npm_pkg "$REVIVE_ROOT" || true
  if [[ -f "${REVIVE_ROOT}/dist/src/index.js" ]]; then
    mkdir -p "${WORK}/crows-revive/gamemode" "${WORK}/crows-revive/dist"
    cp -a "${REVIVE_ROOT}/gamemode/attach-crows-revive.js" "${WORK}/crows-revive/gamemode/attach-crows-revive.js"
    cp -a "${REVIVE_ROOT}/dist/." "${WORK}/crows-revive/dist/"
    log "crows-revive copiado"
  else
    warn "crows-revive dist ausente — rode npm run build em integration/crows-revive"
  fi
fi

# player party/group (autoridade = backend)
PARTY_SRC="${REPO_ROOT}/integration/crows-party/attach-crows-party.js"
if [[ -f "$PARTY_SRC" ]]; then
  mkdir -p "${WORK}/crows-party"
  cp -a "$PARTY_SRC" "${WORK}/crows-party/attach-crows-party.js"
  log "crows-party copiado"
fi

# player death/new spawn alignment
SPAWN_SRC="${REPO_ROOT}/integration/crows-spawn/attach-player-spawn.js"
if [[ -f "$SPAWN_SRC" ]]; then
  mkdir -p "${WORK}/crows-spawn"
  cp -a "$SPAWN_SRC" "${WORK}/crows-spawn/attach-player-spawn.js"
fi

# world loot guard
LOOT_ROOT="${REPO_ROOT}/integration/crows-loot"
if [[ -f "${LOOT_ROOT}/gamemode/attach-crows-loot.js" && -f "${LOOT_ROOT}/dist/src/index.js" ]]; then
  mkdir -p "${WORK}/crows-loot/gamemode" "${WORK}/crows-loot/config" "${WORK}/crows-loot/dist"
  cp -a "${LOOT_ROOT}/gamemode/attach-crows-loot.js" "${WORK}/crows-loot/gamemode/attach-crows-loot.js"
  cp -a "${LOOT_ROOT}/config/loot-policy.json" "${WORK}/crows-loot/config/loot-policy.json"
  cp -a "${LOOT_ROOT}/dist/." "${WORK}/crows-loot/dist/"
fi

# global dungeons (preset + catalog artifact)
DUN_ROOT="${REPO_ROOT}/integration/crows-dungeons"
if [[ -f "${DUN_ROOT}/gamemode/attach-crows-dungeons.js" && -f "${DUN_ROOT}/dist/src/index.js" ]]; then
  mkdir -p "${WORK}/crows-dungeons/gamemode" "${WORK}/crows-dungeons/config/dungeons" "${WORK}/crows-dungeons/config/rewards" "${WORK}/crows-dungeons/dist" "${WORK}/crows-dungeons/generated"
  cp -a "${DUN_ROOT}/gamemode/attach-crows-dungeons.js" "${WORK}/crows-dungeons/gamemode/attach-crows-dungeons.js"
  cp -a "${DUN_ROOT}/config/dungeons/." "${WORK}/crows-dungeons/config/dungeons/"
  if [[ -d "${DUN_ROOT}/config/rewards" ]]; then
    cp -a "${DUN_ROOT}/config/rewards/." "${WORK}/crows-dungeons/config/rewards/"
  fi
  cp -a "${DUN_ROOT}/dist/." "${WORK}/crows-dungeons/dist/"
  if [[ -f "${DUN_ROOT}/generated/dungeon-catalog.json" ]]; then
    cp -a "${DUN_ROOT}/generated/." "${WORK}/crows-dungeons/generated/"
    log "crows-dungeons + catalog + rewards copiados"
  else
    warn "crows-dungeons sem generated/dungeon-catalog.json — mode=preset ficará INVALID"
    log "crows-dungeons copiado (sem catalog)"
  fi
else
  warn "crows-dungeons dist ausente — rode npm run build em integration/crows-dungeons"
fi

# HUD server (opcional)
HUD_SRC="${REPO_ROOT}/integration/skymp-ui"
if [[ -d "${HUD_SRC}/server" ]]; then
  mkdir -p "${WORK}/skymp-ui-server"
  rsync -a "${HUD_SRC}/server/" "${WORK}/skymp-ui-server/server/"
fi

# Resolve entry do auth (dist flat vs dist/src)
AUTH_ENTRY="/work/skymp-auth/index.js"
if [[ -f "${WORK}/skymp-auth/src/index.js" ]]; then
  AUTH_ENTRY="/work/skymp-auth/src/index.js"
elif [[ ! -f "${WORK}/skymp-auth/index.js" ]]; then
  AUTH_ENTRY="/work/skymp-auth/index.js"
fi

cat >"${WORK}/gamemode.js" <<JS
/**
 * Gamemode producao Crows RP — auth + HUD + monsters + clock + inventory.
 * SkyMP copia este arquivo para /tmp; requires devem ser absolutos em /work.
 */
(function crowsRpProductionGamemode() {
  console.log("[crows-rp] gamemode carregado");
  try {
    if (typeof mp === "undefined") {
      console.warn("[crows-rp] mp global ausente - gamemode abort");
      return;
    }

    try {
      const { attachSkyrimRpAuth } = require("${AUTH_ENTRY}");
      attachSkyrimRpAuth(mp);
      console.log("[crows-rp] skymp-auth anexado");
    } catch (e) {
      console.warn("[crows-rp] skymp-auth nao carregado:", e && e.message);
    }

    try {
      const hud = require("/work/skymp-ui-server/server/src/index.js");
      if (typeof hud.attachCrowsHudOffline === "function") {
        hud.attachCrowsHudOffline(mp);
        console.log("[CROWS_HUD] HudService anexado");
      }
    } catch (e) {
      console.warn("[CROWS_HUD] nao carregado:", e && e.message);
    }

    try {
      const attachLoot = require("/work/crows-loot/gamemode/attach-crows-loot.js");
      global.__crowsLoot = attachLoot(mp, {
        configPath: "/work/crows-loot/config/loot-policy.json",
        getHud: () => global.__crowsHud || null,
        getDungeonLootAccess: () => (global.__crowsDungeons && global.__crowsDungeons.lootAccess) || null,
        log: (m) => console.log(m),
      });
      console.log("[CROWS_LOOT] WorldLootGuard anexado");
    } catch (e) {
      console.warn("[CROWS_LOOT] nao carregado:", e && e.message);
    }

    try {
      const monsters = require("/work/crows-monsters/dist/src/index.js");
      if (typeof monsters.attachCrowsMonsters === "function") {
        let serviceKey = process.env.SKYRPR_SERVICE_KEY || "";
        if (!serviceKey) {
          try {
            const fs = require("fs");
            const keyFile = process.env.SKYRPR_SERVICE_KEY_FILE || "/run/secrets/game_server_service_key";
            if (fs.existsSync(keyFile)) serviceKey = String(fs.readFileSync(keyFile, "utf8")).trim();
          } catch (_) {}
        }
        global.__crowsMonsters = monsters.attachCrowsMonsters({
          mp,
          configRoot: "/work/crows-monsters",
          apiBase: process.env.SKYRPR_API_BASE || "http://backend:8080",
          serviceKey,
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
          log: (m) => console.log(m),
        });
        console.log("[CROWS_ENCOUNTER] MonsterEncounterService anexado");
      }
    } catch (e) {
      console.warn("[CROWS_ENCOUNTER] nao carregado:", e && e.message);
    }

    try {
      const attachDungeons = require("/work/crows-dungeons/gamemode/attach-crows-dungeons.js");
      global.__crowsDungeons = attachDungeons(mp, {
        configRoot: "/work/crows-dungeons",
        configPath: "/work/crows-dungeons/config/dungeons/all_catalog_generic_skeever.json",
        log: (m) => console.log(m),
      });
      console.log("[CROWS_DUNGEON] GlobalDungeonManager anexado");
    } catch (e) {
      console.warn("[CROWS_DUNGEON] nao carregado:", e && e.message);
    }

    try {
      const attachWorldClock = require("/work/crows-world-clock/attach-world-clock.js");
      global.__crowsWorldClock = attachWorldClock(mp, {
        startHour: 13,
        timeScale: 8,
        broadcastMs: 5000,
        log: (m) => console.log(m),
      });
      console.log("[CROWS_CLOCK] WorldClock anexado");
    } catch (e) {
      console.warn("[CROWS_CLOCK] nao carregado:", e && e.message);
    }

    try {
      const attachInventory = require("/work/crows-inventory/attach-inventory.js");
      global.__crowsInventory = attachInventory(mp, {
        apiBase: process.env.SKYRPR_API_BASE || "http://backend:8080",
        serviceKey: process.env.SKYRPR_SERVICE_KEY || "",
        pollMs: 1500,
        log: (m) => console.log(m),
      });
      console.log("[CROWS_INV] inventory bridge anexado");
    } catch (e) {
      console.warn("[CROWS_INV] nao carregado:", e && e.message);
    }

    try {
      const attachTrade = require("/work/crows-trade/attach-crows-trade.js");
      let tradeKey = process.env.SKYRPR_SERVICE_KEY || "";
      if (!tradeKey) {
        try {
          const fs = require("fs");
          const keyFile = process.env.SKYRPR_SERVICE_KEY_FILE || "/run/secrets/game_server_service_key";
          if (fs.existsSync(keyFile)) tradeKey = String(fs.readFileSync(keyFile, "utf8")).trim();
        } catch (_) {}
      }
      global.__crowsTrade = attachTrade(mp, {
        apiBase: process.env.SKYRPR_API_BASE || "http://backend:8080",
        serviceKey: tradeKey,
        log: (m) => console.log(m),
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
      console.log("[CROWS_TRADE] trade bridge anexado");
    } catch (e) {
      console.warn("[CROWS_TRADE] nao carregado:", e && e.message);
    }

    try {
      const attachRevive = require("/work/crows-revive/gamemode/attach-crows-revive.js");
      global.__crowsRevive = attachRevive(mp);
      console.log("[CROWS_REVIVE] Revive System anexado");
    } catch (e) {
      console.warn("[CROWS_REVIVE] nao carregado:", e && e.message);
    }

    try {
      const attachParty = require("/work/crows-party/attach-crows-party.js");
      let partyKey = process.env.SKYRPR_SERVICE_KEY || "";
      if (!partyKey) {
        try {
          const fs = require("fs");
          const keyFile = process.env.SKYRPR_SERVICE_KEY_FILE || "/run/secrets/game_server_service_key";
          if (fs.existsSync(keyFile)) partyKey = String(fs.readFileSync(keyFile, "utf8")).trim();
        } catch (_) {}
      }
      global.__crowsParty = attachParty(mp, {
        apiBase: process.env.SKYRPR_API_BASE || "http://backend:8080",
        serviceKey: partyKey,
        log: (m) => console.log(m),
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
      console.log("[CROWS_PARTY] party bridge anexado");
    } catch (e) {
      console.warn("[CROWS_PARTY] nao carregado:", e && e.message);
    }

    try {
      const { attachPlayerSpawn } = require("/work/crows-spawn/attach-player-spawn.js");
      global.__crowsPlayerSpawn = attachPlayerSpawn(mp, {
        settingsPath: "/work/server-settings.json",
        log: (m) => console.log(m),
      });
      console.log("[CROWS_SPAWN] player death/new spawn alinhados");
    } catch (e) {
      console.warn("[CROWS_SPAWN] nao carregado:", e && e.message);
    }
  } catch (e) {
    console.error("[crows-rp] falha no gamemode:", e && e.stack ? e.stack : e);
  }
})();
JS

[[ -f "${WORK}/scam_native.node" ]] || die "scam_native.node faltando em $WORK"
log "Runtime SkyMP pronto (Data do Skyrim NÃO copiada — volume :ro)."
