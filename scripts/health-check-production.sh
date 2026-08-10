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

compose() {
  docker compose --env-file "$ENV_PRODUCTION" \
    -f "${REPO_ROOT}/compose.yml" \
    -f "${REPO_ROOT}/compose.production.yml" \
    "$@"
}

check() {
  local name="$1"
  shift
  # Desliga pipefail no check: grep -q + docker compose gera SIGPIPE (141)
  set +o pipefail
  if "$@"; then
    log "PASS $name"
  else
    warn "FAIL $name"
    FAILED=1
  fi
  set -o pipefail
}

running_service() {
  local svc="$1"
  compose --profile full ps --status running --format '{{.Service}}' 2>/dev/null | grep -Fx "$svc" >/dev/null
}

redis_pong() {
  compose exec -T redis redis-cli ping 2>/dev/null | grep -qi pong
}

feed_ok() {
  curl -fsS "http://127.0.0.1:${FEED_PORT}/releases.stable.json" >/dev/null \
    || curl -fsS "http://127.0.0.1:${FEED_PORT}/" >/dev/null
}

check "backend /health" curl -fsS "http://127.0.0.1:${API_PORT}/health" >/dev/null
check "backend /ready" curl -fsS "http://127.0.0.1:${API_PORT}/ready" >/dev/null

check "postgres interno" \
  compose exec -T postgres pg_isready -U "${POSTGRES_USER:-skyrp}" >/dev/null

check "redis interno" redis_pong
check "container skymp-server" running_service skymp-server

check "porta UDP ${UDP_PORT}" \
  bash -c "ss -uln | grep -E ':${UDP_PORT}[[:space:]]' >/dev/null"

if [[ "${ENABLE_UPDATE_FEED:-0}" == "1" ]]; then
  check "update-feed ${FEED_PORT}" feed_ok
fi

check "backend processo" running_service backend

if [[ "$FAILED" -ne 0 ]]; then
  die "Health checks falharam"
fi
log "Todos os health checks passaram."
