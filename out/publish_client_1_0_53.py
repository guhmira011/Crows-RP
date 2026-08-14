"""Publish client 1.0.53 with patched skymp5-client.js (WORLD-NPC) + current UI."""
from __future__ import annotations

import hashlib
import json
import zipfile
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(r"c:\Projeto SKYRP")
FEED = REPO / "runtime" / "update-feed" / "client"
BASE = FEED / "crows-rp-client-1.0.52.zip"
OUT = FEED / "crows-rp-client-1.0.53.zip"
CLIENT_JS = REPO / "runtime" / "client-staging" / "Data" / "Platform" / "Plugins" / "skymp5-client.js"
UI_JS = REPO / "integration" / "skymp-ui" / "dist" / "client" / "crows-ui-client.js"
VERSION = "1.0.53"

assert BASE.is_file(), BASE
assert CLIENT_JS.is_file(), CLIENT_JS
assert "SKYRP-WORLD-NPC" in CLIENT_JS.read_text(encoding="utf-8")

client_bytes = CLIENT_JS.read_bytes()
ui_bytes = UI_JS.read_bytes() if UI_JS.is_file() else None
client_sha = hashlib.sha256(client_bytes).hexdigest().upper()
ui_sha = hashlib.sha256(ui_bytes).hexdigest().upper() if ui_bytes else None

if OUT.exists():
    OUT.unlink()

replaced_client = False
replaced_ui = False
with zipfile.ZipFile(BASE, "r") as zin, zipfile.ZipFile(
    OUT, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6
) as zout:
    for info in zin.infolist():
        name = info.filename
        data = zin.read(name)
        norm = name.replace("/", "\\")
        if norm.endswith(r"Data\Platform\Plugins\skymp5-client.js") or name.endswith(
            "Data/Platform/Plugins/skymp5-client.js"
        ):
            data = client_bytes
            replaced_client = True
            print("replaced", name)
        if ui_bytes and (
            norm.endswith(r"Data\Platform\Plugins\crows-ui-client.js")
            or name.endswith("Data/Platform/Plugins/crows-ui-client.js")
        ):
            data = ui_bytes
            replaced_ui = True
            print("replaced", name)
        if name.endswith("manifest.json"):
            try:
                man = json.loads(data.decode("utf-8"))
                files = man.get("files") if isinstance(man, dict) else None
                if isinstance(files, list):
                    for e in files:
                        rel = str(e.get("relativeDestination", "")).replace("\\", "/")
                        if rel == "Data/Platform/Plugins/skymp5-client.js":
                            e["sha256"] = client_sha
                            e["size"] = len(client_bytes)
                            e["version"] = VERSION
                        if ui_sha and rel == "Data/Platform/Plugins/crows-ui-client.js":
                            e["sha256"] = ui_sha
                            e["size"] = len(ui_bytes)
                            e["version"] = VERSION
                if isinstance(man, dict):
                    man["version"] = VERSION
                    man["generatedAtUtc"] = datetime.now(timezone.utc).isoformat()
                data = (json.dumps(man, indent=2) + "\n").encode("utf-8")
            except Exception as ex:
                print("manifest patch fail", ex)
        zout.writestr(info, data)

assert replaced_client, "skymp5-client.js not in zip"
print("ui replaced", replaced_ui)

zip_sha = hashlib.sha256(OUT.read_bytes()).hexdigest().upper()
pkg = {
    "packageId": "crows-rp-client",
    "version": VERSION,
    "fileName": OUT.name,
    "sha256": zip_sha,
    "size": OUT.stat().st_size,
    "skympCommit": "2d1ead30a7f1a40b5e0b90cc6f0a0a62dbeeb418",
}
(FEED / "package.json").write_text(json.dumps(pkg, indent=2) + "\n", encoding="utf-8")
print("package.json", pkg)

# verify zip content
with zipfile.ZipFile(OUT, "r") as z:
    name = next(
        n
        for n in z.namelist()
        if n.replace("/", "\\").endswith(r"Data\Platform\Plugins\skymp5-client.js")
    )
    body = z.read(name).decode("utf-8", "replace")
    print("verify markers", body.count("SKYRP-WORLD-NPC"), "bind log", "[SKYRP] FormView bind" in body)

# bump local profile manifest
man_path = Path.home() / "AppData/Local/CrowsRP/ClientProfile/official/current/manifest.json"
if man_path.is_file():
    d = json.loads(man_path.read_text(encoding="utf-8"))
    d["version"] = VERSION
    man_path.write_text(json.dumps(d, indent=2) + "\n", encoding="utf-8")
    print("profile manifest", VERSION)
