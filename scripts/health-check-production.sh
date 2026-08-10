#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/production-common.sh
source "${SCRIPT_DIR}/lib/production-common.sh"

load_env_production
REPO_ROOT="${CROWS_HEALTH_ROOT:-}"
if [[ -z "$REPO_ROOT" || ! -d "$REPO_ROOT" ]]; then
  REPO_ROOT="${CROWS_LIVE_ROOT:-}"
fi
if [[ -z "$REPO_ROOT" || ! -d "$REPO_ROOT" ]]; then
  REPO_ROOT="${CURRENT_LINK}"
fi
[[ -d "$REPO_ROOT" ]] || REPO_ROOT="${REPO_LINK}"
[[ -d "$REPO_ROOT" ]] || die "Checkout não encontrado (live/current/repository)"

API_PORT="${PUBLIC_API_PORT:-8080}"
UDP_PORT="${GAME_SERVER_PORT:-4000}"
FEED_PORT="${PUBLIC_UPDATE_FEED_PORT:-8090}"
FAILED=0

check() {
  local name="$1"
  shift
  if "$@"; then
    log "PASS $name"
  else
    warn "FAIL $name"
    FAILED=1
  fi
}

check "backend /health" curl -fsS "http://127.0.0.1:${API_PORT}/health" >/dev/null
check "backend /ready" curl -fsS "http://127.0.0.1:${API_PORT}/ready" >/dev/null

check "postgres interno" \
  docker compose --env-file "$ENV_PRODUCTION" -f "${REPO_ROOT}/compose.yml" -f "${REPO_ROOT}/compose.production.yml" \
    exec -T postgres pg_isready -U "${POSTGRES_USER:-skyrp}" >/dev/null

check "redis interno" \
  docker compose --env-file "$ENV_PRODUCTION" -f "${REPO_ROOT}/compose.yml" -f "${REPO_ROOT}/compose.production.yml" \
    exec -T redis redis-cli ping | grep -qi pong

check "container skymp-server" \
  docker compose --env-file "$ENV_PRODUCTION" -f "${REPO_ROOT}/compose.yml" -f "${REPO_ROOT}/compose.production.yml" \
    --profile full ps --status running skymp-server 2>/dev/null | grep -q skymp-server

# UDP: não usar TCP connect. Verifica socket em estado UNCONN/UDP.
check "porta UDP ${UDP_PORT}" \
  bash -c "ss -uln | grep -E ':${UDP_PORT}\\s' >/dev/null"

if [[ "${ENABLE_UPDATE_FEED:-0}" == "1" ]]; then
  check "update-feed ${FEED_PORT}" curl -fsS "http://127.0.0.1:${FEED_PORT}/releases.stable.json" >/dev/null \
    || curl -fsS "http://127.0.0.1:${FEED_PORT}/" >/dev/null
fi

# Heartbeat leve: ready já cobre DB/Redis; opcional adapter
check "backend processo" \
  docker compose --env-file "$ENV_PRODUCTION" -f "${REPO_ROOT}/compose.yml" -f "${REPO_ROOT}/compose.production.yml" \
    ps --status running backend | grep -q backend

if [[ "$FAILED" -ne 0 ]]; then
  die "Health checks falharam"
fi
log "Todos os health checks passaram."
