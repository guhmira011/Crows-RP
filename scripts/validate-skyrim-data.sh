#!/usr/bin/env bash
# Valida pasta Data do Skyrim (proprietária) — nunca copia para imagem/Git.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/production-common.sh
source "${SCRIPT_DIR}/lib/production-common.sh"

REPO_ROOT="${REPO_ROOT:-}"
if [[ -z "$REPO_ROOT" ]]; then
  REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
fi

SETTINGS_CANDIDATES=(
  "${REPO_ROOT}/docker/skymp-server/server-settings.production.json"
  "${REPO_ROOT}/docker/skymp-server/server-settings.docker.json"
)

DATA_PATH="${1:-${SKYRIM_DATA_PATH:-${PROPRIETARY_DATA}}}"
OPTIONAL_HASHES="${CROWS_ROOT}/proprietary/skyrim-data.sha256"

usage() {
  cat <<EOF
Uso: $0 [CAMINHO_DATA]

Valida ESMs exigidos pelo server-settings (loadOrder).
Não copia arquivos. Não inclui nada em imagem Docker.
EOF
}

[[ "${1:-}" == "-h" || "${1:-}" == "--help" ]] && { usage; exit 0; }

[[ -n "$DATA_PATH" ]] || die "SKYRIM_DATA_PATH vazio.
Coloque os ESMs em ${PROPRIETARY_DATA} (ou defina SKYRIM_DATA_PATH) e rode novamente.
Arquivos proprietários NÃO são baixados automaticamente."

[[ -d "$DATA_PATH" ]] || die "Diretório Skyrim Data inexistente: $DATA_PATH
Copie manualmente a pasta Data do Skyrim SE para esse caminho (somente host).
Ex.: /opt/crows-rp/proprietary/skyrim-data/{Skyrim.esm,Update.esm,...}"

SETTINGS=""
for c in "${SETTINGS_CANDIDATES[@]}"; do
  if [[ -f "$c" ]]; then SETTINGS="$c"; break; fi
done
[[ -n "$SETTINGS" ]] || die "server-settings*.json não encontrado no repositório"

mapfile -t REQUIRED < <(SETTINGS_JSON="$SETTINGS" python3 - <<'PY'
import json, os
from pathlib import Path
p = Path(os.environ["SETTINGS_JSON"])
data = json.loads(p.read_text(encoding="utf-8"))
for item in data.get("loadOrder", []):
    name = Path(item).name
    if name:
        print(name)
PY
)

[[ "${#REQUIRED[@]}" -gt 0 ]] || die "loadOrder vazio em $SETTINGS"

log "Validando Skyrim Data em: $DATA_PATH"
log "Fonte de requisitos: $SETTINGS"
ok=1
for name in "${REQUIRED[@]}"; do
  f="${DATA_PATH}/${name}"
  if [[ ! -f "$f" ]]; then
    warn "Ausente: $name"
    ok=0
    continue
  fi
  if [[ ! -r "$f" ]]; then
    warn "Sem leitura: $name"
    ok=0
    continue
  fi
  sz=$(wc -c <"$f" | tr -d ' ')
  if [[ "$sz" -le 0 ]]; then
    warn "Tamanho zero: $name"
    ok=0
    continue
  fi
  if [[ -f "$OPTIONAL_HASHES" ]]; then
    expected=$(awk -v n="$name" '$2==n {print $1}' "$OPTIONAL_HASHES" | head -n1)
    if [[ -n "$expected" ]]; then
      actual=$(sha256_file "$f")
      if [[ "$actual" != "$expected" ]]; then
        warn "SHA-256 divergente: $name"
        ok=0
        continue
      fi
    fi
  fi
  log "OK $name (${sz} bytes)"
done

[[ "$ok" -eq 1 ]] || die "Validação Skyrim Data falhou. Monte como volume :ro — não embutir em imagem."

log "Skyrim Data válido (somente volume read-only no Compose)."
