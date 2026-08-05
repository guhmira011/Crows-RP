#!/bin/sh
set -e
cd /work

if [ ! -f scam_native.node ]; then
  echo "ERRO: scam_native.node Linux ausente em /work"
  echo "Rode no host: .\\scripts\\Build-SkyMpServerLinuxDocker.ps1"
  exit 1
fi

# Detecta ELF vs PE (Windows MZ)
magic=$(od -An -N2 -tx1 scam_native.node 2>/dev/null | tr -d ' \n')
case "$magic" in
  4d5a*|4D5A*)
    echo "ERRO: scam_native.node e binario Windows (MZ). Precisa do build Linux."
    echo "Rode: .\\scripts\\Build-SkyMpServerLinuxDocker.ps1"
    exit 1
    ;;
esac

if [ ! -d node_modules ]; then
  echo "Instalando dependencias npm..."
  npm install --omit=dev
fi

echo "Iniciando SkyMP server (port=$(node -e "console.log(require('./server-settings.json').port||7777)"))..."
exec node dist_back/skymp5-server.js
