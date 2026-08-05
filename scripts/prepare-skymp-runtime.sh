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

rsync -a --delete \
  --exclude node_modules \
  --exclude logs \
  "${ART}/" "${WORK}/"

TPL="${REPO_ROOT}/docker/skymp-server"
cp -a "${TPL}/run.sh" "${WORK}/run.sh"
cp -a "${TPL}/server-settings.production.json" "${WORK}/server-settings.json"
sed -i 's/\r$//' "${WORK}/run.sh" || true
chmod +x "${WORK}/run.sh"

# masterKey / port a partir do env de produção
python3 - <<PY
import json, os
from pathlib import Path
p = Path("${WORK}/server-settings.json")
data = json.loads(p.read_text(encoding="utf-8"))
data["masterKey"] = os.environ.get("GAME_SERVER_ID", data.get("masterKey", "crows-rp-1"))
data["port"] = int(os.environ.get("GAME_SERVER_PORT", data.get("port", 4000)))
data["name"] = os.environ.get("GAME_SERVER_NAME", data.get("name", "Crows RP"))
p.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
PY

# Gamemode + skymp-auth (código nosso do repo; dist JS)
AUTH_SRC="${REPO_ROOT}/integration/skymp-auth"
if [[ -d "$AUTH_SRC" ]]; then
  if [[ ! -f "${AUTH_SRC}/dist/index.js" ]]; then
    log "Build integration/skymp-auth..."
    if [[ ! -d "${AUTH_SRC}/node_modules" ]]; then
      (cd "$AUTH_SRC" && npm install)
    fi
    (cd "$AUTH_SRC" && npm run build)
  fi
  [[ -f "${AUTH_SRC}/dist/index.js" ]] || die "skymp-auth dist/index.js ausente após build"
  mkdir -p "${WORK}/skymp-auth"
  rsync -a "${AUTH_SRC}/dist/" "${WORK}/skymp-auth/"
  cat >"${WORK}/gamemode.js" <<'JS'
console.log("[crows-rp] gamemode carregado");
try {
  const { attachSkyrimRpAuth } = require("/work/skymp-auth/index.js");
  if (typeof mp !== "undefined") {
    attachSkyrimRpAuth(mp);
    console.log("[crows-rp] skymp-auth anexado");
  }
} catch (e) {
  console.warn("[crows-rp] skymp-auth nao carregado:", e && e.message);
}
JS
else
  cp -a "${TPL}/gamemode.js" "${WORK}/gamemode.js"
fi

[[ -f "${WORK}/scam_native.node" ]] || die "scam_native.node faltando em $WORK"
log "Runtime SkyMP pronto (Data do Skyrim NÃO copiada — volume :ro)."
