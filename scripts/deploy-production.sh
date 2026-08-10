#!/usr/bin/env bash
# Deploy de produção Crows RP (manual ou via self-hosted runner).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/production-common.sh
source "${SCRIPT_DIR}/lib/production-common.sh"

REF=""
FORCE_SKYMP=0
SKIP_BACKUP=0
DRY_RUN=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --ref) REF="$2"; shift 2 ;;
    --force-skymp-build) FORCE_SKYMP=1; shift ;;
    --skip-backup) SKIP_BACKUP=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help)
      cat <<EOF
Uso: sudo $0 [--ref <git-ref>] [--force-skymp-build] [--skip-backup] [--dry-run]
EOF
      exit 0 ;;
    *) die "Arg desconhecido: $1" ;;
  esac
done

is_root || die "Deploy exige privilégios para symlink/compose (sudo)"
require_cmd git
require_cmd docker
require_cmd flock
require_cmd rsync
require_cmd curl

acquire_deploy_lock
load_env_production
export CROWS_SECRETS_DIR="$SECRETS_DIR"
export SKYMP_WORK_DIR="${SKYMP_WORK_DIR:-$SKYMP_WORK}"
export SKYRIM_DATA_PATH="${SKYRIM_DATA_PATH:-$PROPRIETARY_DATA}"
export UPDATE_FEED_HOST_DIR="${UPDATE_FEED_HOST_DIR:-$UPDATE_FEED_DIR}"

[[ -d "${REPO_LINK}/.git" ]] || die "Ausente checkout em $REPO_LINK — rode bootstrap"

PREV_REF=""
if [[ -L "$CURRENT_LINK" || -d "$CURRENT_LINK" ]]; then
  PREV_REF=$(git -C "$CURRENT_LINK" rev-parse HEAD 2>/dev/null || true)
fi

REF="${REF:-origin/main}"
TS=$(date -u +%Y%m%dT%H%M%SZ)
RELEASE_ID="${TS}-$(echo "$REF" | tr '/:' '--')"
RELEASE_DIR="${RELEASES_DIR}/${RELEASE_ID}"

PLAN=()
plan() { PLAN+=("$*"); log "[plan] $*"; }

plan "Lock adquirido"
plan "Ref solicitada: $REF"
plan "Release dir: $RELEASE_DIR"

if [[ "$DRY_RUN" -eq 1 ]]; then
  plan "DRY-RUN: fetch + diff apenas"
  git -C "$REPO_LINK" fetch --all --tags --prune
  NEW_SHA=$(git -C "$REPO_LINK" rev-parse "$REF")
  CHANGES="full"
  if [[ -n "$PREV_REF" ]]; then
    CHANGES=$(detect_changes "$PREV_REF" "$NEW_SHA" "$REPO_LINK")
  fi
  plan "Commit alvo: $NEW_SHA"
  plan "Mudanças detectadas: $CHANGES"
  plan "Validaria secrets, Skyrim Data, cache SkyMP, compose config"
  plan "NÃO alteraria containers, migrations nem symlink"
  printf '%s\n' "${PLAN[@]}"
  exit 0
fi

# Secrets
for s in jwt_secret postgres_password game_server_service_key refresh_token_secret; do
  read_secret_file "${SECRETS_DIR}/${s}"
done
[[ -f "$ENV_PRODUCTION" ]] || die "env.production ausente"

# Fetch + release checkout
git -C "$REPO_LINK" fetch --all --tags --prune
NEW_SHA=$(git -C "$REPO_LINK" rev-parse "$REF")
mkdir -p "$RELEASE_DIR"
git -C "$REPO_LINK" archive --format=tar "$NEW_SHA" | tar -x -C "$RELEASE_DIR"
# versão meta
git -C "$REPO_LINK" rev-parse "$NEW_SHA" >"${RELEASE_DIR}/.release-commit"
echo "$PREV_REF" >"${RELEASE_DIR}/.release-previous"
date -u +%Y-%m-%dT%H:%M:%SZ >"${RELEASE_DIR}/.release-created"

CHANGES="full"
if [[ -n "$PREV_REF" ]]; then
  CHANGES=$(detect_changes "$PREV_REF" "$NEW_SHA" "$REPO_LINK")
fi
log "Componentes: $CHANGES"
echo "$CHANGES" >"${RELEASE_DIR}/.release-changes"

export REPO_ROOT="$RELEASE_DIR"
load_versions_env "${RELEASE_DIR}/deploy/versions.env"

# Testes (quando possível)
if [[ "$CHANGES" == *"backend"* || "$CHANGES" == "full" ]]; then
  log "Rodando testes backend (container efêmero)..."
  docker compose --env-file "$ENV_PRODUCTION" -f "${RELEASE_DIR}/compose.yml" \
    run --rm --no-deps backend python -m pytest -q || warn "Testes backend falharam ou indisponíveis — revise antes de prod crítica"
fi

# Compose config
docker compose --env-file "$ENV_PRODUCTION" \
  -f "${RELEASE_DIR}/compose.yml" -f "${RELEASE_DIR}/compose.production.yml" \
  --profile full config >/dev/null
log "Compose validado"

"${RELEASE_DIR}/scripts/validate-skyrim-data.sh" "$SKYRIM_DATA_PATH"

# SkyMP cache/build
BUILD_ARGS=()
[[ "$FORCE_SKYMP" -eq 1 ]] && BUILD_ARGS+=(--force)
if [[ "$CHANGES" == *"skymp"* || "$CHANGES" == "full" || "$FORCE_SKYMP" -eq 1 ]]; then
  "${RELEASE_DIR}/scripts/build-skymp-linux.sh" "${BUILD_ARGS[@]}"
else
  # ainda garante artefato presente
  "${RELEASE_DIR}/scripts/build-skymp-linux.sh" "${BUILD_ARGS[@]}"
fi
"${RELEASE_DIR}/scripts/prepare-skymp-runtime.sh" "$RELEASE_DIR"

# Backup pré-migration
if [[ "$SKIP_BACKUP" -eq 0 ]]; then
  BDIR="${PERSISTENT_DIR}/backups/${TS}"
  mkdir -p "$BDIR"
  echo "$PREV_REF" >"${BDIR}/previous-commit.txt"
  cp -a "$ENV_PRODUCTION" "${BDIR}/env.production"
  if docker compose --env-file "$ENV_PRODUCTION" -f "${CURRENT_LINK}/compose.yml" -f "${CURRENT_LINK}/compose.production.yml" \
      ps --status running postgres 2>/dev/null | grep -q postgres; then
    log "Backup PostgreSQL..."
    docker compose --env-file "$ENV_PRODUCTION" -f "${CURRENT_LINK}/compose.yml" -f "${CURRENT_LINK}/compose.production.yml" \
      exec -T postgres pg_dump -U "${POSTGRES_USER:-skyrp}" "${POSTGRES_DB:-skyrp}" \
      | gzip >"${BDIR}/postgres.sql.gz"
  else
    warn "Postgres não estava up — backup SQL ignorado"
  fi
  # retenção
  find "${PERSISTENT_DIR}/backups" -mindepth 1 -maxdepth 1 -type d -mtime +"${BACKUP_RETENTION_DAYS:-14}" -exec rm -rf {} + 2>/dev/null || true
  log "Backup em $BDIR"
fi

# Imagens
PROFILES=(--profile full)
[[ "${ENABLE_UPDATE_FEED:-0}" == "1" ]] && PROFILES+=(--profile update-feed)

if [[ -n "${CROWS_BACKEND_IMAGE:-}" && -n "${CROWS_IMAGE_TAG:-}" ]]; then
  docker pull "${CROWS_BACKEND_IMAGE}:${CROWS_IMAGE_TAG}" || true
fi

docker compose --env-file "$ENV_PRODUCTION" \
  -f "${RELEASE_DIR}/compose.yml" -f "${RELEASE_DIR}/compose.production.yml" \
  "${PROFILES[@]}" build backend

# Subir (migrations no command do backend)
docker compose --env-file "$ENV_PRODUCTION" \
  -f "${RELEASE_DIR}/compose.yml" -f "${RELEASE_DIR}/compose.production.yml" \
  "${PROFILES[@]}" up -d

# Health antes de promover symlink (usa arquivos da nova release)
sleep 8
if ! CROWS_HEALTH_ROOT="$RELEASE_DIR" "${RELEASE_DIR}/scripts/health-check-production.sh"; then
  warn "Health falhou — mantendo symlink anterior ($PREV_REF). Containers da nova release podem estar up; revise logs."
  die "Deploy abortado na promoção (health)"
fi

# Promover
ln -sfn "$RELEASE_DIR" "${CROWS_ROOT}/current"
# Atualiza working clone
git -C "$REPO_LINK" checkout -f "$NEW_SHA" >/dev/null 2>&1 || true

# Retenção releases
mapfile -t ALL_REL < <(ls -1dt "${RELEASES_DIR}"/* 2>/dev/null || true)
KEEP="${RELEASE_RETENTION:-5}"
CUR_RESOLVED="$(readlink -f "${CROWS_ROOT}/current" 2>/dev/null || true)"
if [[ "${#ALL_REL[@]}" -gt "$KEEP" ]]; then
  for ((i=KEEP; i<${#ALL_REL[@]}; i++)); do
    [[ "$(readlink -f "${ALL_REL[$i]}")" == "$CUR_RESOLVED" ]] && continue
    rm -rf "${ALL_REL[$i]}"
    log "Release antiga removida: ${ALL_REL[$i]}"
  done
fi

if [[ "$CHANGES" == *"launcher"* ]]; then
  warn "Alterações de launcher detectadas — NÃO reiniciam o servidor. Publique o feed Velopack no pipeline separado."
fi

cat <<EOF

======== RELATÓRIO DEPLOY ========
Release:     $RELEASE_DIR
Commit:      $NEW_SHA
Anterior:    ${PREV_REF:-none}
Changes:     $CHANGES
SkyMP:       ${SKYMP_COMMIT} (buildVersion=${SKYMP_BUILD_VERSION})
Health:      OK
Symlink:     $CURRENT_LINK
Backup skip: $SKIP_BACKUP
=================================
EOF
