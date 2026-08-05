#!/usr/bin/env bash
# Rollback de aplicação (NÃO reverte migrations automaticamente).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/production-common.sh
source "${SCRIPT_DIR}/lib/production-common.sh"

TARGET=""
LIST_ONLY=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --to) TARGET="$2"; shift 2 ;;
    --list) LIST_ONLY=1; shift ;;
    -h|--help)
      echo "Uso: sudo $0 [--list] [--to <release-dir|name>]"; exit 0 ;;
    *) die "Arg desconhecido: $1" ;;
  esac
done

is_root || die "Rollback exige sudo"
load_env_production
export CROWS_SECRETS_DIR="$SECRETS_DIR"
export SKYMP_WORK_DIR="${SKYMP_WORK_DIR:-$SKYMP_WORK}"

echo "Releases disponíveis:"
mapfile -t RELS < <(ls -1dt "${RELEASES_DIR}"/* 2>/dev/null || true)
if [[ "${#RELS[@]}" -eq 0 ]]; then
  die "Nenhuma release em $RELEASES_DIR"
fi
for i in "${!RELS[@]}"; do
  mark=""
  [[ -e "$CURRENT_LINK" && "$(readlink -f "$CURRENT_LINK")" == "$(readlink -f "${RELS[$i]}")" ]] && mark=" (current)"
  echo "  [$i] $(basename "${RELS[$i]}")$mark"
done

[[ "$LIST_ONLY" -eq 1 ]] && exit 0

if [[ -z "$TARGET" ]]; then
  # anterior à current
  CUR=$(readlink -f "$CURRENT_LINK" 2>/dev/null || true)
  TARGET=""
  for r in "${RELS[@]}"; do
    if [[ "$(readlink -f "$r")" != "$CUR" ]]; then
      TARGET="$r"
      break
    fi
  done
fi

# Resolver nome curto
if [[ ! -d "$TARGET" ]]; then
  if [[ -d "${RELEASES_DIR}/${TARGET}" ]]; then
    TARGET="${RELEASES_DIR}/${TARGET}"
  else
    die "Release não encontrada: $TARGET"
  fi
fi

warn "ATENÇÃO: rollback de aplicação NÃO reverte schema do PostgreSQL."
warn "Se a release alvo for incompatível com o schema atual, o /ready pode falhar."
warn "Backups em ${PERSISTENT_DIR}/backups/ — restauração SQL é manual."

acquire_deploy_lock

# Revalidar artefato SkyMP da release alvo se versions.env diferir
export REPO_ROOT="$TARGET"
load_versions_env "${TARGET}/deploy/versions.env"
"${TARGET}/scripts/build-skymp-linux.sh"
"${TARGET}/scripts/prepare-skymp-runtime.sh" "$TARGET"
"${TARGET}/scripts/validate-skyrim-data.sh" "${SKYRIM_DATA_PATH:-$PROPRIETARY_DATA}"

PROFILES=(--profile full)
[[ "${ENABLE_UPDATE_FEED:-0}" == "1" ]] && PROFILES+=(--profile update-feed)

docker compose --env-file "$ENV_PRODUCTION" \
  -f "${TARGET}/compose.yml" -f "${TARGET}/compose.production.yml" \
  "${PROFILES[@]}" up -d

sleep 8
if ! CROWS_HEALTH_ROOT="$TARGET" "${TARGET}/scripts/health-check-production.sh"; then
  die "Rollback falhou nos health checks"
fi

ln -sfn "$TARGET" "${CROWS_ROOT}/current"
log "Rollback OK → $TARGET"
log "Verifique compatibilidade de schema/migrations manualmente se necessário."
