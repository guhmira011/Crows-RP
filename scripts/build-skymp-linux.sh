#!/usr/bin/env bash
# Clona SkyMP do upstream oficial e compila artefato Linux com cache local.
# Nunca adiciona ao Git Crows-RP. Nunca publica o artefato.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/production-common.sh
source "${SCRIPT_DIR}/lib/production-common.sh"

REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
FORCE=0
CONFIRM_DIRTY=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --force) FORCE=1; shift ;;
    --yes-dirty) CONFIRM_DIRTY=1; shift ;;
    -h|--help)
      echo "Uso: $0 [--force] [--yes-dirty]"; exit 0 ;;
    *) die "Arg desconhecido: $1" ;;
  esac
done

require_cmd git
require_cmd docker
require_cmd sha256sum
require_cmd python3
require_cmd openssl

load_versions_env "${REPO_ROOT}/deploy/versions.env"
ARCH="$(uname -m)"
[[ "$ARCH" == "x86_64" || "$ARCH" == "amd64" ]] || die "Arquitetura não suportada: $ARCH (exige x86_64)"

OUT_DIR="$(artifact_dir_for_commit)"
MANIFEST="${OUT_DIR}/manifest.json"
CACHE_KEY="$(artifact_cache_key)"

validate_artifact() {
  [[ -f "$MANIFEST" ]] || return 1
  python3 - <<'PY' "$MANIFEST" "$CACHE_KEY" || return 1
import json, sys, hashlib
from pathlib import Path
manifest_path = Path(sys.argv[1])
expected_key = sys.argv[2]
m = json.loads(manifest_path.read_text())
if m.get("cacheKey") != expected_key:
    raise SystemExit(1)
base = manifest_path.parent
for f in m.get("files", []):
    p = base / f["name"]
    if not p.is_file():
        raise SystemExit(1)
    h = hashlib.sha256(p.read_bytes()).hexdigest()
    if h != f["sha256"]:
        raise SystemExit(1)
    if p.stat().st_size <= 0:
        raise SystemExit(1)
# scam_native must be ELF
native = base / "scam_native.node"
magic = native.read_bytes()[:4]
if magic[:2] == b"MZ":
    raise SystemExit(1)
if magic != b"\x7fELF":
    # still allow if marked linux in manifest
    if m.get("nativeFormat") != "ELF":
        raise SystemExit(1)
print("ok")
PY
}

if [[ "$FORCE" -eq 0 ]] && validate_artifact >/dev/null 2>&1; then
  log "Cache SkyMP válido: $OUT_DIR (key=$CACHE_KEY)"
  exit 0
fi

if [[ "$FORCE" -eq 1 ]]; then
  log "Rebuild forçado (--force)"
fi

mkdir -p "$EXTERNAL_SKYMP" "$(dirname "$OUT_DIR")"
BUILD_IMAGE="${SKYMP_VCPKG_IMAGE:-skymp/skymp-vcpkg-deps:733f2d5}"
BUILD_SCRIPT="${REPO_ROOT}/docker/skymp-server/build-linux-in-container.sh"
[[ -f "$BUILD_SCRIPT" ]] || die "Ausente $BUILD_SCRIPT"

if [[ ! -d "${EXTERNAL_SKYMP}/.git" ]]; then
  log "Clonando SkyMP upstream (shallow history + fetch commit)..."
  git clone --filter=blob:none "${SKYMP_REPOSITORY}" "$EXTERNAL_SKYMP"
fi

remote_url=$(git -C "$EXTERNAL_SKYMP" remote get-url origin)
case "$remote_url" in
  *skyrim-multiplayer/skymp*) ;;
  *) die "Remote não é o upstream oficial: $remote_url" ;;
esac

if [[ -n "$(git -C "$EXTERNAL_SKYMP" status --porcelain)" ]]; then
  if [[ "$CONFIRM_DIRTY" -ne 1 ]]; then
    die "Working tree SkyMP suja em $EXTERNAL_SKYMP. Confirme com --yes-dirty ou limpe manualmente."
  fi
  warn "Working tree suja — continuando por --yes-dirty"
fi

log "Fetch + checkout detached ${SKYMP_COMMIT}"
git -C "$EXTERNAL_SKYMP" fetch --tags --prune origin
git -C "$EXTERNAL_SKYMP" checkout --detach "$SKYMP_COMMIT"
git -C "$EXTERNAL_SKYMP" submodule update --init --recursive

LINUX_BUILD="${EXTERNAL_SKYMP}/build-linux"
mkdir -p "$LINUX_BUILD" \
  "${LINUX_BUILD}/_vcpkg_buildtrees" \
  "${LINUX_BUILD}/_vcpkg_packages" \
  "${LINUX_BUILD}/_vcpkg_downloads"

# Garantir LF no script
sed -i 's/\r$//' "$BUILD_SCRIPT" || true

log "Pull imagem de build: $BUILD_IMAGE"
docker pull "$BUILD_IMAGE"
docker pull "${SKYMP_RUNTIME_IMAGE:-skymp/skymp-runtime-base:733f2d5}"

JOBS="${JOBS:-$(nproc)}"
START_TS=$(date +%s)
log "Compilando skymp5-server (jobs=$JOBS)..."

docker run --rm \
  -u skymp \
  -v "${EXTERNAL_SKYMP}:/src" \
  -v "${LINUX_BUILD}:/src/build" \
  -v "${LINUX_BUILD}/_vcpkg_buildtrees:/src/vcpkg/buildtrees" \
  -v "${LINUX_BUILD}/_vcpkg_packages:/src/vcpkg/packages" \
  -v "${LINUX_BUILD}/_vcpkg_downloads:/src/vcpkg/downloads" \
  -v "${BUILD_SCRIPT}:/tmp/build-linux-in-container.sh:ro" \
  -w /src \
  -e VCPKG_DISABLE_METRICS=1 \
  -e CI=1 \
  -e "JOBS=${JOBS}" \
  -e CONFIGURE_ONLY=0 \
  "$BUILD_IMAGE" \
  bash /tmp/build-linux-in-container.sh

NATIVE_SRC="${LINUX_BUILD}/dist/server/scam_native.node"
[[ -f "$NATIVE_SRC" ]] || die "scam_native.node não gerado"

rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"

copy_if_exists() {
  local src="$1" dst="$2"
  if [[ -e "$src" ]]; then
    if [[ -d "$src" ]]; then
      rm -rf "$dst"
      cp -a "$src" "$dst"
    else
      cp -a "$src" "$dst"
    fi
  fi
}

cp -a "$NATIVE_SRC" "${OUT_DIR}/scam_native.node"
copy_if_exists "${LINUX_BUILD}/dist/server/dist_back" "${OUT_DIR}/dist_back"
copy_if_exists "${LINUX_BUILD}/dist/server/package.json" "${OUT_DIR}/package.json"
copy_if_exists "${LINUX_BUILD}/dist/server/yarn.lock" "${OUT_DIR}/yarn.lock"
copy_if_exists "${LINUX_BUILD}/dist/server/data" "${OUT_DIR}/data"

# Hashes + manifesto
HASH_LIST="${OUT_DIR}/.sha256.txt"
: >"$HASH_LIST"
while IFS= read -r -d '' f; do
  rel="${f#${OUT_DIR}/}"
  [[ "$rel" == "manifest.json" || "$rel" == ".sha256.txt" ]] && continue
  printf '%s  %s\n' "$(sha256_file "$f")" "$rel" >>"$HASH_LIST"
done < <(find "$OUT_DIR" -type f -print0)

END_TS=$(date +%s)
DURATION=$((END_TS - START_TS))
RESOLVED=$(git -C "$EXTERNAL_SKYMP" rev-parse HEAD)

OUT_DIR="$OUT_DIR" HASH_LIST="$HASH_LIST" RESOLVED="$RESOLVED" \
SKYMP_COMMIT="$SKYMP_COMMIT" SKYMP_BUILD_VERSION="$SKYMP_BUILD_VERSION" \
CACHE_KEY="$CACHE_KEY" ARCH="$ARCH" BUILD_IMAGE="$BUILD_IMAGE" \
RUNTIME_IMAGE="${SKYMP_RUNTIME_IMAGE:-skymp/skymp-runtime-base:733f2d5}" \
DURATION="$DURATION" BUILT_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
python3 - <<'PY'
import json, os
from pathlib import Path
out = Path(os.environ["OUT_DIR"])
files = []
for line in Path(os.environ["HASH_LIST"]).read_text().splitlines():
    if not line.strip():
        continue
    sha, name = line.split("  ", 1)
    p = out / name
    files.append({"name": name, "sha256": sha, "size": p.stat().st_size})
manifest = {
  "packageId": "skymp-server-linux",
  "commit": os.environ["RESOLVED"],
  "commitRequested": os.environ["SKYMP_COMMIT"],
  "buildVersion": os.environ["SKYMP_BUILD_VERSION"],
  "cacheKey": os.environ["CACHE_KEY"],
  "arch": os.environ["ARCH"],
  "buildImage": os.environ["BUILD_IMAGE"],
  "runtimeImage": os.environ["RUNTIME_IMAGE"],
  "nativeFormat": "ELF",
  "builtAtUtc": os.environ["BUILT_AT"],
  "durationSeconds": int(os.environ["DURATION"]),
  "files": files,
}
(out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
Path(os.environ["HASH_LIST"]).unlink(missing_ok=True)
PY

validate_artifact >/dev/null
log "Artefato SkyMP pronto em $OUT_DIR (${DURATION}s) — somente local, fora do Git."
