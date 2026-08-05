#!/usr/bin/env bash
# Gera secrets de desenvolvimento em deploy/secrets-dev/ (nunca commitar).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIR="${ROOT}/deploy/secrets-dev"
mkdir -p "$DIR"
for name in jwt_secret postgres_password game_server_service_key refresh_token_secret; do
  if [[ -f "${DIR}/${name}" ]]; then
    echo "preservado ${name}"
  else
    openssl rand -hex 48 >"${DIR}/${name}"
    chmod 0600 "${DIR}/${name}"
    echo "criado ${name}"
  fi
done
