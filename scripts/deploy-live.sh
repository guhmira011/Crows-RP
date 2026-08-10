#!/usr/bin/env bash
# Deploy one-shot do Crows RP no servidor live.
# Atualiza git, runtime SkyMP, rebuilda backend e sobe o stack.
#
# Uso:
#   sudo /home/crowsrp/deploy.sh
#   sudo ./scripts/deploy-live.sh
#   sudo ./scripts/deploy-live.sh --ref origin/main --skip-backup
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/production-common.sh
source "${SCRIPT_DIR}/lib/production-common.sh"

REF="origin/main"
SKIP_BACKUP=0
SKIP_SKYMP_BUILD=0
DRY_RUN=0
FORCE_SKYMP=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --ref) REF="$2"; shift 2 ;;
    --skip-backup) SKIP_BACKUP=1; shift ;;
    --skip-skymp-build) SKIP_SKYMP_BUILD=1; shift ;;
    --force-skymp-build) FORCE_SKYMP=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help)
      cat <<EOF
Uso: sudo $0 [opcoes]

Atualiza o checkout live, prepara SkyMP, rebuilda e sobe containers.

Opcoes:
  --ref <git-ref>         Default: origin/main
  --skip-backup           Nao faz pg_dump antes do deploy
  --skip-skymp-build      Nao reconstroi artefato SkyMP (usa cache)
  --force-skymp-build     Forca rebuild do artefato SkyMP
  --dry-run               So mostra o plano

Paths:
  Secrets/env:  /opt/crows-rp/secrets/env.production
  Live compose: \$CROWS_LIVE_ROOT (default /home/crowsrp/Desktop/Crows-RP)
  Runtime:      /opt/crows-rp/persistent/skymp-work
EOF
      exit 0 ;;
    *) die "Arg desconhecido: $1" ;;
  esac
done

is_root || die "Rode com sudo/root"
require_cmd git
require_cmd docker
require_cmd curl
require_cmd rsync
require_cmd python3
require_cmd flock

acquire_deploy_lock
load_env_production
export CROWS_SECRETS_DIR="$SECRETS_DIR"
export SKYMP_WORK_DIR="${SKYMP_WORK_DIR:-$SKYMP_WORK}"
export SKYRIM_DATA_PATH="${SKYRIM_DATA_PATH:-$PROPRIETARY_DATA}"
export UPDATE_FEED_HOST_DIR="${UPDATE_FEED_HOST_DIR:-$UPDATE_FEED_DIR}"

LIVE_ROOT="${CROWS_LIVE_ROOT:-/home/crowsrp/Desktop/Crows-RP}"
if [[ ! -d "${LIVE_ROOT}/.git" ]]; then
  if [[ -d "${REPO_LINK}/.git" ]]; then
    warn "CROWS_LIVE_ROOT invalido ($LIVE_ROOT) — usando $REPO_LINK"
    LIVE_ROOT="$REPO_LINK"
  else
    die "Checkout live ausente: $LIVE_ROOT"
  fi
fi

[[ -f "$ENV_PRODUCTION" ]] || die "Ausente $ENV_PRODUCTION"
for s in jwt_secret postgres_password game_server_service_key refresh_token_secret; do
  read_secret_file "${SECRETS_DIR}/${s}"
done

git config --global --add safe.directory "$LIVE_ROOT" 2>/dev/null || true
git config --global --add safe.directory "$REPO_LINK" 2>/dev/null || true

PREV_SHA="$(git -C "$LIVE_ROOT" rev-parse HEAD 2>/dev/null || true)"

log "Live root: $LIVE_ROOT"
log "Ref: $REF"
log "Commit atual: ${PREV_SHA:-none}"

if [[ "$DRY_RUN" -eq 1 ]]; then
  git -C "$LIVE_ROOT" fetch --all --tags --prune
  NEW_SHA="$(git -C "$LIVE_ROOT" rev-parse "$REF")"
  log "DRY-RUN alvo: $NEW_SHA"
  git -C "$LIVE_ROOT" log --oneline "${PREV_SHA:-HEAD}..${NEW_SHA}" | head -20 || true
  exit 0
fi

TS="$(date -u +%Y%m%dT%H%M%SZ)"

# --- Backup opcional ---
if [[ "$SKIP_BACKUP" -eq 0 ]]; then
  BDIR="${PERSISTENT_DIR}/backups/${TS}"
  mkdir -p "$BDIR"
  echo "${PREV_SHA:-none}" >"${BDIR}/previous-commit.txt"
  cp -a "$ENV_PRODUCTION" "${BDIR}/env.production"
  if docker compose --env-file "$ENV_PRODUCTION" \
      -f "${LIVE_ROOT}/compose.yml" -f "${LIVE_ROOT}/compose.production.yml" \
      ps --status running postgres 2>/dev/null | grep -q postgres; then
    log "Backup PostgreSQL..."
    docker compose --env-file "$ENV_PRODUCTION" \
      -f "${LIVE_ROOT}/compose.yml" -f "${LIVE_ROOT}/compose.production.yml" \
      exec -T postgres pg_dump -U "${POSTGRES_USER:-skyrp}" "${POSTGRES_DB:-skyrp}" \
      | gzip >"${BDIR}/postgres.sql.gz" || warn "Backup SQL falhou"
  else
    warn "Postgres nao estava up — backup SQL ignorado"
  fi
  find "${PERSISTENT_DIR}/backups" -mindepth 1 -maxdepth 1 -type d -mtime +"${BACKUP_RETENTION_DAYS:-14}" \
    -exec rm -rf {} + 2>/dev/null || true
  log "Backup em $BDIR"
fi

# --- Git update (live + mirror opt) ---
update_checkout() {
  local root="$1"
  [[ -d "${root}/.git" ]] || return 0
  git config --global --add safe.directory "$root" 2>/dev/null || true
  # descarta sujo local de scripts CRLF / settings que bloqueariam pull
  git -C "$root" fetch --all --tags --prune
  local target
  target="$(git -C "$root" rev-parse "$REF")"
  git -C "$root" checkout -f main >/dev/null 2>&1 || git -C "$root" checkout -f -B main "$target"
  git -C "$root" reset --hard "$target"
  log "Atualizado $root -> $(git -C "$root" rev-parse --short HEAD)"
}

update_checkout "$LIVE_ROOT"
if [[ "$LIVE_ROOT" != "$REPO_LINK" && -d "${REPO_LINK}/.git" ]]; then
  update_checkout "$REPO_LINK"
fi

NEW_SHA="$(git -C "$LIVE_ROOT" rev-parse HEAD)"
export REPO_ROOT="$LIVE_ROOT"
load_versions_env "${LIVE_ROOT}/deploy/versions.env"

# --- Validar Skyrim Data ---
# bash explicito: checkouts vindos do Windows podem perder o bit +x
bash "${LIVE_ROOT}/scripts/validate-skyrim-data.sh" "$SKYRIM_DATA_PATH"

# --- SkyMP artifact + runtime ---
BUILD_ARGS=()
[[ "$FORCE_SKYMP" -eq 1 ]] && BUILD_ARGS+=(--force)
if [[ "$SKIP_SKYMP_BUILD" -eq 0 ]]; then
  bash "${LIVE_ROOT}/scripts/build-skymp-linux.sh" "${BUILD_ARGS[@]}"
else
  log "Skip build SkyMP — usando cache em $ARTIFACTS_SKYMP"
fi
bash "${LIVE_ROOT}/scripts/prepare-skymp-runtime.sh" "$LIVE_ROOT"

# Alinha spawnPoint persistido (morte) com startPoints antes de subir o SkyMP
if [[ -x "${LIVE_ROOT}/scripts/fix-player-spawnpoints.sh" ]] || [[ -f "${LIVE_ROOT}/scripts/fix-player-spawnpoints.sh" ]]; then
  bash "${LIVE_ROOT}/scripts/fix-player-spawnpoints.sh" "${SKYMP_WORK_DIR}" || warn "fix-player-spawnpoints falhou"
fi

# --- Compose validate / build / up ---
PROFILES=(--profile full)
[[ "${ENABLE_UPDATE_FEED:-0}" == "1" ]] && PROFILES+=(--profile update-feed)

docker compose --env-file "$ENV_PRODUCTION" \
  -f "${LIVE_ROOT}/compose.yml" -f "${LIVE_ROOT}/compose.production.yml" \
  "${PROFILES[@]}" config >/dev/null
log "Compose validado"

docker compose --env-file "$ENV_PRODUCTION" \
  -f "${LIVE_ROOT}/compose.yml" -f "${LIVE_ROOT}/compose.production.yml" \
  "${PROFILES[@]}" build backend

docker compose --env-file "$ENV_PRODUCTION" \
  -f "${LIVE_ROOT}/compose.yml" -f "${LIVE_ROOT}/compose.production.yml" \
  "${PROFILES[@]}" up -d --remove-orphans

# Garante restart do skymp para pegar gamemode/settings novos
docker compose --env-file "$ENV_PRODUCTION" \
  -f "${LIVE_ROOT}/compose.yml" -f "${LIVE_ROOT}/compose.production.yml" \
  --profile full restart skymp-server || true

sleep 8
if ! CROWS_HEALTH_ROOT="$LIVE_ROOT" bash "${LIVE_ROOT}/scripts/health-check-production.sh"; then
  die "Health checks falharam — revise logs (docker compose logs)"
fi

# Atualiza symlink current para o live (compat com docs antigas)
ln -sfn "$LIVE_ROOT" "${CROWS_ROOT}/current" 2>/dev/null || true

# Espelha env example amigavel em /home/crowsrp
if [[ -d /home/crowsrp ]]; then
  cat >/home/crowsrp/deploy.sh <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
LIVE="${CROWS_LIVE_ROOT:-/home/crowsrp/Desktop/Crows-RP}"
exec bash "$LIVE/scripts/deploy-live.sh" "$@"
EOF
  chmod +x /home/crowsrp/deploy.sh
  cp -a "${LIVE_ROOT}/deploy/env.production.example" /home/crowsrp/env.production.example
  cat >/home/crowsrp/ENVS.txt <<EOF
Crows RP — onde estao os envs de producao
=========================================
Arquivo principal (NAO versionado):
  /opt/crows-rp/secrets/env.production

Secrets (arquivos separados):
  /opt/crows-rp/secrets/jwt_secret
  /opt/crows-rp/secrets/refresh_token_secret
  /opt/crows-rp/secrets/game_server_service_key
  /opt/crows-rp/secrets/postgres_password

Exemplo no repo:
  ${LIVE_ROOT}/deploy/env.production.example
  /home/crowsrp/env.production.example

Live compose:
  ${LIVE_ROOT}

Deploy:
  sudo /home/crowsrp/deploy.sh
EOF
  chown crowsrp:crowsrp /home/crowsrp/deploy.sh /home/crowsrp/env.production.example /home/crowsrp/ENVS.txt 2>/dev/null || true
fi

cat <<EOF

======== DEPLOY LIVE OK ========
Live:        $LIVE_ROOT
Commit:      $NEW_SHA
Anterior:    ${PREV_SHA:-none}
SkyMP:       ${SKYMP_COMMIT} (buildVersion=${SKYMP_BUILD_VERSION})
Env:         $ENV_PRODUCTION
Runtime:     $SKYMP_WORK_DIR
Health:      OK
================================
EOF
