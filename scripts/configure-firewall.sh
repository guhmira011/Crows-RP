#!/usr/bin/env bash
# Configura UFW com confirmação explícita. Nunca fecha SSH.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/production-common.sh
source "${SCRIPT_DIR}/lib/production-common.sh"

CONFIRM=0
ENABLE_FEED=0
SSH_PORT=22
API_PORT=8080
UDP_PORT=4000
TCP_GAME=4001
FEED_PORT=8090

while [[ $# -gt 0 ]]; do
  case "$1" in
    --i-understand) CONFIRM=1; shift ;;
    --enable-update-feed) ENABLE_FEED=1; shift ;;
    --ssh-port) SSH_PORT="$2"; shift 2 ;;
    --api-port) API_PORT="$2"; shift 2 ;;
    --udp-port) UDP_PORT="$2"; shift 2 ;;
    --tcp-game-port) TCP_GAME="$2"; shift 2 ;;
    --feed-port) FEED_PORT="$2"; shift 2 ;;
    -h|--help)
      cat <<EOF
Uso: sudo $0 --i-understand [opções]

Opções:
  --enable-update-feed
  --ssh-port N (default 22)
  --api-port N (default 8080)
  --udp-port N (default 4000)
  --tcp-game-port N (default 4001)
  --feed-port N (default 8090)

NÃO abre PostgreSQL/Redis.
EOF
      exit 0 ;;
    *) die "Arg desconhecido: $1" ;;
  esac
done

[[ "$CONFIRM" -eq 1 ]] || die "Recusado: passe --i-understand para aplicar regras UFW."
is_root || die "Execute com sudo"
command -v ufw >/dev/null || die "ufw não disponível nesta distribuição"

ufw allow "${SSH_PORT}/tcp" comment "crows-rp-ssh"
ufw allow "${API_PORT}/tcp" comment "crows-rp-api"
ufw allow "${UDP_PORT}/udp" comment "crows-rp-skymp-udp"
ufw allow "${TCP_GAME}/tcp" comment "crows-rp-skymp-tcp"
if [[ "$ENABLE_FEED" -eq 1 ]]; then
  ufw allow "${FEED_PORT}/tcp" comment "crows-rp-update-feed"
fi

ufw --force enable
ufw status verbose
log "Firewall aplicado. Postgres/Redis permanecem fechados no host."
