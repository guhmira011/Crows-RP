#!/bin/sh
set -e
cd /work

if [ -n "${SKYRPR_SERVICE_KEY_FILE:-}" ] && [ -f "$SKYRPR_SERVICE_KEY_FILE" ]; then
  SKYRPR_SERVICE_KEY="$(tr -d '\r\n' < "$SKYRPR_SERVICE_KEY_FILE")"
  export SKYRPR_SERVICE_KEY
fi

if [ ! -f scam_native.node ]; then
  echo "ERRO: scam_native.node Linux ausente em /work"
  echo "Compile no host com: ./scripts/build-skymp-linux.sh"
  exit 1
fi

# Detecta ELF vs PE (Windows MZ)
magic=$(od -An -N2 -tx1 scam_native.node 2>/dev/null | tr -d ' \n')
case "$magic" in
  4d5a*|4D5A*)
    echo "ERRO: scam_native.node e binario Windows (MZ). Precisa do build Linux."
    echo "Rode: ./scripts/build-skymp-linux.sh"
    exit 1
    ;;
esac

if [ ! -d node_modules ]; then
  echo "Instalando dependencias npm..."
  npm install --omit=dev
fi

echo "Iniciando SkyMP server (port=$(node -e "console.log(require('./server-settings.json').port||7777)"))..."
exec node dist_back/skymp5-server.js
