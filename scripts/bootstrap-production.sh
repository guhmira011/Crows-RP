#!/usr/bin/env bash
# Primeiro provisionamento idempotente do Crows RP em Linux dedicado.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/production-common.sh
source "${SCRIPT_DIR}/lib/production-common.sh"

START_TS=$(date +%s)
REPORT=()
report() { REPORT+=("$*"); log "$*"; }

is_root || die "Bootstrap exige root (sudo ./scripts/bootstrap-production.sh)"

# Detectar distro
. /etc/os-release 2>/dev/null || true
ID_LIKE="${ID_LIKE:-}${ID:-}"
case "${ID:-unknown}-${ID_LIKE}" in
  *ubuntu*|*debian*|*pop*) DISTRO_OK=1 ;;
  *) warn "Distro ${ID:-unknown} não listada como testada; continuando com checagens genéricas"; DISTRO_OK=0 ;;
esac
report "Distro: ${PRETTY_NAME:-unknown}"

ARCH="$(uname -m)"
[[ "$ARCH" == "x86_64" || "$ARCH" == "amd64" ]] || die "Arquitetura inválida: $ARCH"
report "Arch: $ARCH"

require_cmd git
require_cmd openssl
require_cmd curl
require_cmd python3
require_cmd sha256sum
require_cmd rsync || apt-get install -y rsync 2>/dev/null || true
require_cmd rsync

if ! command -v docker >/dev/null; then
  die "Docker Engine ausente. Instale Docker e reexecute o bootstrap."
fi
docker info >/dev/null || die "Docker não responde (daemon ativo?)"
if docker compose version >/dev/null 2>&1; then
  report "Docker Compose: $(docker compose version --short 2>/dev/null || echo ok)"
else
  die "Docker Compose plugin ausente"
fi

# Recursos mínimos
MEM_KB=$(awk '/MemTotal/ {print $2}' /proc/meminfo)
MEM_GB=$((MEM_KB / 1024 / 1024))
DISK_GB=$(df -BG / | awk 'NR==2 {gsub(/G/,""); print $4}')
[[ "$MEM_GB" -ge 4 ]] || warn "Memória baixa: ${MEM_GB}GB (recomendado ≥8GB para build SkyMP)"
[[ "$DISK_GB" -ge 40 ]] || warn "Disco livre baixo: ${DISK_GB}GB (recomendado ≥80GB)"
report "Memória≈${MEM_GB}GB Disco_livre≈${DISK_GB}GB"

SERVICE_USER="${CROWS_SERVICE_USER:-crows}"
if ! id "$SERVICE_USER" >/dev/null 2>&1; then
  useradd --system --home "$CROWS_ROOT" --shell /usr/sbin/nologin "$SERVICE_USER"
  report "Usuário de serviço criado: $SERVICE_USER"
else
  report "Usuário de serviço já existe: $SERVICE_USER"
fi

# Árvore
mkdir -p \
  "$REPO_LINK" \
  "$EXTERNAL_SKYMP" \
  "$ARTIFACTS_SKYMP" \
  "$PROPRIETARY_DATA" \
  "$SECRETS_DIR" \
  "$RELEASES_DIR" \
  "${PERSISTENT_DIR}/postgres" \
  "${PERSISTENT_DIR}/redis" \
  "${PERSISTENT_DIR}/logs/skymp" \
  "${PERSISTENT_DIR}/backups" \
  "$UPDATE_FEED_DIR" \
  "$RUNNER_DIR" \
  "$SKYMP_WORK"

chmod 750 "$CROWS_ROOT"
chmod 700 "$SECRETS_DIR"
chown -R "${SERVICE_USER}:${SERVICE_USER}" "$CROWS_ROOT"
# secrets só root/serviço
chown -R root:"$SERVICE_USER" "$SECRETS_DIR"
chmod 700 "$SECRETS_DIR"

# Checkout: se script roda de um clone, sincroniza para repository/
BOOT_SRC="$(cd "${SCRIPT_DIR}/.." && pwd)"
if [[ -d "${BOOT_SRC}/.git" ]]; then
  if [[ ! -d "${REPO_LINK}/.git" ]]; then
    report "Clonando/espelhando Crows-RP → $REPO_LINK"
    git clone "$BOOT_SRC" "$REPO_LINK" || git clone https://github.com/LucasMagnoSP/Crows-RP.git "$REPO_LINK"
  else
    report "Checkout em $REPO_LINK já presente"
  fi
  # Preferir conteúdo atual do boot src se for o mesmo remoto
  git -C "$REPO_LINK" remote get-url origin >/dev/null 2>&1 || true
else
  [[ -d "${REPO_LINK}/.git" ]] || git clone https://github.com/LucasMagnoSP/Crows-RP.git "$REPO_LINK"
fi
chown -R "${SERVICE_USER}:${SERVICE_USER}" "$REPO_LINK"
export REPO_ROOT="$REPO_LINK"
ln -sfn "$REPO_LINK" "$CURRENT_LINK"

# Secrets (não sobrescrever)
ensure_secret() {
  local name="$1"
  local path="${SECRETS_DIR}/${name}"
  if [[ -f "$path" ]]; then
    report "Secret existente preservado: $name"
  else
    generate_secret >"$path"
    report "Secret gerado: $name"
  fi
  chmod 0600 "$path"
  chown root:"$SERVICE_USER" "$path"
}

ensure_secret jwt_secret
ensure_secret postgres_password
ensure_secret game_server_service_key
ensure_secret refresh_token_secret

if [[ ! -f "$ENV_PRODUCTION" ]]; then
  cp "${REPO_ROOT}/deploy/env.production.example" "$ENV_PRODUCTION"
  # Preencher paths
  sed -i "s|^CROWS_ROOT=.*|CROWS_ROOT=${CROWS_ROOT}|" "$ENV_PRODUCTION"
  sed -i "s|^SKYRIM_DATA_PATH=.*|SKYRIM_DATA_PATH=${PROPRIETARY_DATA}|" "$ENV_PRODUCTION"
  chmod 0600 "$ENV_PRODUCTION"
  chown root:"$SERVICE_USER" "$ENV_PRODUCTION"
  report "Criado $ENV_PRODUCTION — edite GAME_SERVER_PUBLIC_HOST antes de produção pública"
else
  report "env.production preservado"
fi

# Export para compose
grep -q '^CROWS_SECRETS_DIR=' "$ENV_PRODUCTION" || echo "CROWS_SECRETS_DIR=${SECRETS_DIR}" >>"$ENV_PRODUCTION"
grep -q '^SKYMP_WORK_DIR=' "$ENV_PRODUCTION" || echo "SKYMP_WORK_DIR=${SKYMP_WORK}" >>"$ENV_PRODUCTION"
grep -q '^UPDATE_FEED_HOST_DIR=' "$ENV_PRODUCTION" || echo "UPDATE_FEED_HOST_DIR=${UPDATE_FEED_DIR}" >>"$ENV_PRODUCTION"
grep -q '^CROWS_PG_DATA=' "$ENV_PRODUCTION" || echo "CROWS_PG_DATA=${PERSISTENT_DIR}/postgres" >>"$ENV_PRODUCTION"

load_env_production
export SKYRIM_DATA_PATH="${SKYRIM_DATA_PATH:-$PROPRIETARY_DATA}"
export CROWS_SECRETS_DIR="$SECRETS_DIR"
export SKYMP_WORK_DIR="$SKYMP_WORK"

# Skyrim Data (manual)
if ! "${REPO_ROOT}/scripts/validate-skyrim-data.sh" "$SKYRIM_DATA_PATH"; then
  die "Skyrim Data inválida em $SKYRIM_DATA_PATH
Copie manualmente os ESMs exigidos (ver docker/skymp-server/server-settings.production.json).
Nada será baixado automaticamente (conteúdo proprietário)."
fi

# SkyMP build/cache (Docker exige usuário no grupo docker; bootstrap roda como root)
FORCE_FLAG=()
[[ "${FORCE_SKYMP_BUILD:-0}" == "1" ]] && FORCE_FLAG+=(--force)
chmod +x "${REPO_ROOT}/scripts/"*.sh "${REPO_ROOT}/scripts/lib/"*.sh || true
CROWS_ROOT="$CROWS_ROOT" "${REPO_ROOT}/scripts/build-skymp-linux.sh" "${FORCE_FLAG[@]}"
"${REPO_ROOT}/scripts/prepare-skymp-runtime.sh" "$REPO_ROOT"
chown -R "${SERVICE_USER}:${SERVICE_USER}" "$EXTERNAL_SKYMP" "$ARTIFACTS_SKYMP" "$SKYMP_WORK" || true

# Imagens
cd "$REPO_ROOT"
PROFILES=(--profile full)
[[ "${ENABLE_UPDATE_FEED:-0}" == "1" ]] && PROFILES+=(--profile update-feed)

docker compose --env-file "$ENV_PRODUCTION" \
  -f compose.yml -f compose.production.yml \
  "${PROFILES[@]}" build backend

docker compose --env-file "$ENV_PRODUCTION" \
  -f compose.yml -f compose.production.yml \
  "${PROFILES[@]}" up -d

# Health
sleep 5
"${REPO_ROOT}/scripts/health-check-production.sh"

END_TS=$(date +%s)
cat <<EOF

======== RELATÓRIO BOOTSTRAP CROWS RP ========
Root:           $CROWS_ROOT
Repository:     $REPO_ROOT
SkyMP external: $EXTERNAL_SKYMP
Artifacts:      $ARTIFACTS_SKYMP
Skyrim Data:    $SKYRIM_DATA_PATH (volume :ro)
Secrets:        $SECRETS_DIR (0700/0600)
Duração:        $((END_TS - START_TS))s
Itens manuais restantes:
  - Ajustar GAME_SERVER_PUBLIC_HOST em $ENV_PRODUCTION
  - Liberar firewall (sudo ./scripts/configure-firewall.sh --i-understand)
  - Instalar self-hosted runner (docs/SELF_HOSTED_RUNNER_SETUP.md)
  - Pipeline do launcher permanece separado
=============================================
EOF

for line in "${REPORT[@]}"; do echo " - $line"; done
