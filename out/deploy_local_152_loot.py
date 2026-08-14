"""Deploy corpse loot + client 1.0.50 to local Docker (152.243.189.244)."""
from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import zipfile
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(r"c:\Projeto SKYRP")
WORK = REPO / "runtime" / "docker" / "skymp-server"
FEED = REPO / "runtime" / "update-feed" / "client"
UI_JS = REPO / "integration" / "skymp-ui" / "dist" / "client" / "crows-ui-client.js"
LOOT_SRC = REPO / "integration" / "crows-loot"

VERSION = "1.0.52"
BASE_ZIP = FEED / "crows-rp-client-1.0.51.zip"
OUT_ZIP = FEED / f"crows-rp-client-{VERSION}.zip"


def sync_tree(src: Path, dst: Path) -> None:
    if dst.exists():
        shutil.rmtree(dst)
    shutil.copytree(src, dst)
    print(f"synced {src} -> {dst}")


def main() -> None:
    assert UI_JS.is_file(), UI_JS
    assert (LOOT_SRC / "dist" / "src" / "corpse-loot-opener.js").is_file()
    assert BASE_ZIP.is_file(), BASE_ZIP

    sync_tree(LOOT_SRC / "dist", WORK / "crows-loot" / "dist")
    sync_tree(LOOT_SRC / "config", WORK / "crows-loot" / "config")
    sync_tree(LOOT_SRC / "gamemode", WORK / "crows-loot" / "gamemode")
    shutil.copy2(LOOT_SRC / "package.json", WORK / "crows-loot" / "package.json")

    policy = WORK / "crows-loot" / "config" / "loot-policy.json"
    print("policy:", policy.read_text(encoding="utf-8")[:200])

    ui_bytes = UI_JS.read_bytes()
    ui_sha = hashlib.sha256(ui_bytes).hexdigest().upper()
    print("ui", ui_sha, len(ui_bytes), "openCorpse", ui_bytes.count(b"loot:openCorpse"))

    if OUT_ZIP.exists():
        OUT_ZIP.unlink()

    replaced = False
    with zipfile.ZipFile(BASE_ZIP, "r") as zin, zipfile.ZipFile(
        OUT_ZIP, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6
    ) as zout:
        for info in zin.infolist():
            name = info.filename
            data = zin.read(name)
            norm = name.replace("/", "\\")
            if norm.endswith(r"Data\Platform\Plugins\crows-ui-client.js"):
                data = ui_bytes
                replaced = True
                print("replaced", repr(name))
            if name.endswith("manifest.json"):
                try:
                    man = json.loads(data.decode("utf-8"))
                    files = man.get("files") if isinstance(man, dict) else None
                    if isinstance(files, list):
                        for e in files:
                            rel = str(e.get("relativeDestination", "")).replace("\\", "/")
                            if rel == "Data/Platform/Plugins/crows-ui-client.js":
                                e["sha256"] = ui_sha
                                e["size"] = len(ui_bytes)
                    if isinstance(man, dict):
                        man["version"] = VERSION
                        man["generatedAtUtc"] = datetime.now(timezone.utc).isoformat()
                    data = (json.dumps(man, indent=2) + "\n").encode("utf-8")
                except Exception as ex:
                    print("manifest patch fail", ex)
            zout.writestr(info, data)

    assert replaced, "crows-ui-client.js not found in base zip"

    # also refresh current/ if present
    current_ui = FEED / "current" / "Data" / "Platform" / "Plugins" / "crows-ui-client.js"
    if current_ui.parent.is_dir():
        current_ui.write_bytes(ui_bytes)
        print("updated", current_ui)

    zip_sha = hashlib.sha256(OUT_ZIP.read_bytes()).hexdigest().upper()
    pkg = {
        "packageId": "crows-rp-client",
        "version": VERSION,
        "fileName": OUT_ZIP.name,
        "sha256": zip_sha,
        "size": OUT_ZIP.stat().st_size,
        "skympCommit": "2d1ead30a7f1a40b5e0b90cc6f0a0a62dbeeb418",
    }
    (FEED / "package.json").write_text(json.dumps(pkg, indent=2) + "\n", encoding="utf-8")
    print("package.json", pkg)

    with zipfile.ZipFile(OUT_ZIP, "r") as z:
        ui_name = next(
            n
            for n in z.namelist()
            if n.replace("/", "\\").endswith(r"Data\Platform\Plugins\crows-ui-client.js")
        )
        content = z.read(ui_name)
        print("verify zip openCorpse", content.count(b"loot:openCorpse"))


if __name__ == "__main__":
    main()
