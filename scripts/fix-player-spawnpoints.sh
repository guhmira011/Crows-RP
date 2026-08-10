#!/usr/bin/env bash
# Alinha spawnPoint dos ChangeForms de players com startPoints de producao.
set -euo pipefail

WORK="${1:-/opt/crows-rp/persistent/skymp-work}"
SETTINGS="${WORK}/server-settings.json"
CF_DIR="${WORK}/world/changeForms"

[[ -d "$CF_DIR" ]] || { echo "changeForms ausente: $CF_DIR"; exit 1; }
[[ -f "$SETTINGS" ]] || { echo "settings ausente: $SETTINGS"; exit 1; }

python3 - <<PY
import json
from pathlib import Path

settings = json.loads(Path("${SETTINGS}").read_text(encoding="utf-8"))
sp = (settings.get("startPoints") or [None])[0]
if not sp:
    raise SystemExit("startPoints ausente em settings")

pos = [float(sp["pos"][0]), float(sp["pos"][1]), float(sp["pos"][2])]
angle = float(sp.get("angleZ", 178))
world = str(sp.get("worldOrCell") or "0x3c")
if world.lower().startswith("0x"):
    cell = f"{int(world, 16):x}:Skyrim.esm"
elif ":" in world:
    cell = world
else:
    cell = f"{world}:Skyrim.esm"

cf_dir = Path("${CF_DIR}")
updated = 0
for path in sorted(cf_dir.glob("*.json")):
    data = json.loads(path.read_text(encoding="utf-8"))
    pid = data.get("profileId")
    if pid is None or int(pid) < 0:
        continue
    before = (
        data.get("spawnPoint_pos"),
        data.get("spawnPoint_rot"),
        data.get("spawnPoint_cellOrWorldDesc"),
    )
    data["spawnPoint_pos"] = pos
    data["spawnPoint_rot"] = [0.0, 0.0, angle]
    data["spawnPoint_cellOrWorldDesc"] = cell
    after = (
        data.get("spawnPoint_pos"),
        data.get("spawnPoint_rot"),
        data.get("spawnPoint_cellOrWorldDesc"),
    )
    if before != after:
        path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
        updated += 1
        print(f"updated {path.name} profileId={pid} spawnPoint={pos} cell={cell}")

print(f"done updated={updated}")
PY
