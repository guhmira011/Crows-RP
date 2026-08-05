#!/usr/bin/env bash
# Biblioteca compartilhada — NÃO executar diretamente.
# shellcheck shell=bash

set -euo pipefail

CROWS_ROOT="${CROWS_ROOT:-/opt/crows-rp}"
REPO_LINK="${CROWS_ROOT}/repository"
EXTERNAL_SKYMP="${CROWS_ROOT}/external/skymp"
ARTIFACTS_SKYMP="${CROWS_ROOT}/artifacts/skymp"
PROPRIETARY_DATA="${CROWS_ROOT}/proprietary/skyrim-data"
SECRETS_DIR="${CROWS_ROOT}/secrets"
RELEASES_DIR="${CROWS_ROOT}/releases"
PERSISTENT_DIR="${CROWS_ROOT}/persistent"
UPDATE_FEED_DIR="${CROWS_ROOT}/update-feed"
RUNNER_DIR="${CROWS_ROOT}/runner"
CURRENT_LINK="${CROWS_ROOT}/current"
SKYMP_WORK="${CROWS_ROOT}/persistent/skymp-work"
DEPLOY_LOCK="${CROWS_ROOT}/persistent/deploy.lock"
ENV_PRODUCTION="${SECRETS_DIR}/env.production"

log()  { printf '[%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
warn() { printf '[%s] WARN: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; }
die()  { printf '[%s] ERROR: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; exit 1; }

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "Comando obrigatório ausente: $1"
}

is_root() { [[ "$(id -u)" -eq 0 ]]; }

sha256_file() {
  sha256sum "$1" | awk '{print $1}'
}

read_secret_file() {
  local f="$1"
  [[ -f "$f" ]] || die "Secret ausente: $f"
  # Não ecoar o valor — apenas validar não-vazio
  local sz
  sz=$(wc -c <"$f" | tr -d ' ')
  [[ "$sz" -gt 8 ]] || die "Secret muito curto ou vazio: $(basename "$f")"
}

generate_secret() {
  # 48 bytes → ~64 chars hex
  openssl rand -hex 48
}

load_versions_env() {
  local f="${1:-}"
  if [[ -z "$f" ]]; then
    if [[ -n "${REPO_ROOT:-}" && -f "${REPO_ROOT}/deploy/versions.env" ]]; then
      f="${REPO_ROOT}/deploy/versions.env"
    elif [[ -f "${CURRENT_LINK}/deploy/versions.env" ]]; then
      f="${CURRENT_LINK}/deploy/versions.env"
    elif [[ -f "${REPO_LINK}/deploy/versions.env" ]]; then
      f="${REPO_LINK}/deploy/versions.env"
    else
      die "deploy/versions.env não encontrado"
    fi
  fi
  # shellcheck disable=SC1090
  set -a
  # shellcheck source=/dev/null
  source "$f"
  set +a
  [[ -n "${SKYMP_COMMIT:-}" ]] || die "SKYMP_COMMIT vazio em versions.env"
  [[ -n "${SKYMP_BUILD_VERSION:-}" ]] || die "SKYMP_BUILD_VERSION vazio"
  [[ -n "${SKYMP_REPOSITORY:-}" ]] || die "SKYMP_REPOSITORY vazio"
}

load_env_production() {
  [[ -f "$ENV_PRODUCTION" ]] || die "Ausente $ENV_PRODUCTION — rode bootstrap ou copie deploy/env.production.example"
  set -a
  # shellcheck source=/dev/null
  source "$ENV_PRODUCTION"
  set +a
}

artifact_cache_key() {
  local arch
  arch="$(uname -m)"
  printf '%s\n' "${SKYMP_COMMIT}+${SKYMP_BUILD_VERSION}+${arch}"
}

artifact_dir_for_commit() {
  printf '%s/%s\n' "$ARTIFACTS_SKYMP" "$SKYMP_COMMIT"
}

compose_cmd() {
  local root="${1:-${REPO_ROOT:-$CURRENT_LINK}}"
  docker compose \
    --env-file "$ENV_PRODUCTION" \
    -f "${root}/compose.yml" \
    -f "${root}/compose.production.yml" \
    "$@"
}

acquire_deploy_lock() {
  require_cmd flock
  mkdir -p "$(dirname "$DEPLOY_LOCK")"
  exec 9>"$DEPLOY_LOCK"
  flock -n 9 || die "Outro deploy está em andamento (lock: $DEPLOY_LOCK)"
}

detect_changes() {
  # stdout: full|backend|skymp|launcher|none
  local prev="$1" new="$2" repo="$3"
  local files
  if ! files=$(git -C "$repo" diff --name-only "${prev}..${new}" 2>/dev/null); then
    echo "full"
    return
  fi
  if [[ -z "$files" ]]; then
    echo "none"
    return
  fi
  local need_full=0 need_backend=0 need_skymp=0 need_launcher=0
  while IFS= read -r f; do
    [[ -z "$f" ]] && continue
    case "$f" in
      deploy/*|compose.yml|compose.production.yml|docker/*)
        need_full=1 ;;
      backend/*)
        need_backend=1 ;;
      integration/skymp-auth/*|integration/skymp-hud/*)
        need_skymp=1 ;;
      SkyrimRPLauncher/*|scripts/Pack-Launcher.ps1|scripts/Publish-Launcher.ps1|scripts/Test-LauncherUpdate.ps1)
        need_launcher=1 ;;
      *)
        need_full=1 ;;
    esac
  done <<<"$files"
  if [[ "$need_full" -eq 1 ]]; then
    echo "full"
  else
    local out=()
    [[ "$need_backend" -eq 1 ]] && out+=("backend")
    [[ "$need_skymp" -eq 1 ]] && out+=("skymp")
    [[ "$need_launcher" -eq 1 ]] && out+=("launcher")
    if [[ "${#out[@]}" -eq 0 ]]; then
      echo "full"
    else
      IFS=,; echo "${out[*]}"
    fi
  fi
}
