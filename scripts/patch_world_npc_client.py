"""Apply SKYRP-WORLD-NPC patches to bundled skymp5-client.js"""
from __future__ import annotations

import sys
from pathlib import Path

MARKER = "SKYRP-WORLD-NPC"


def patch(path: Path) -> None:
    text = path.read_text(encoding="utf-8")
    if MARKER in text:
        print("OK already patched", path)
        return

    nl = "\r\n" if "\r\n" in text else "\n"

    old_bind = (
        "var refId = model.refrId && model.refrId < 0xff000000 ? model.refrId : undefined;"
        + nl
        + "        if (refId) {"
        + nl
        + "            if (this.refrId !== refId) {"
        + nl
        + "                this.destroy();"
        + nl
        + "                this.refrId = model.refrId;"
        + nl
        + "                this.ready = true;"
        + nl
        + "                var refr_2 = skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.ObjectReference.from(skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.Game.getFormEx(this.refrId));"
        + nl
        + "                if (refr_2) {"
        + nl
        + "                    var base = refr_2.getBaseObject();"
        + nl
        + "                    if (base) {"
        + nl
        + "                        _extensions_objectReferenceEx__WEBPACK_IMPORTED_MODULE_7__.ObjectReferenceEx.dealWithRef(refr_2, base);"
        + nl
        + "                    }"
        + nl
        + "                }"
        + nl
        + "            }"
        + nl
        + "        }"
    )
    new_bind = f"""/* {MARKER} */ var refId = undefined;
        if (model.refrId && model.refrId < 0xff000000) {{
            refId = model.refrId;
        }}
        else if (model.refrId && model.refrId >= 0x100000000 && model.refrId < 0x100000000 + 0xff000000) {{
            var worldId = model.refrId - 0x100000000;
            var existingWorld = skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.ObjectReference.from(skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.Game.getFormEx(worldId));
            if (existingWorld && skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.Actor.from(existingWorld)) {{
                refId = worldId;
            }}
        }}
        if (refId) {{
            if (this.refrId !== refId) {{
                this.destroy();
                this.refrId = refId;
                this.ready = true;
                var refr_2 = skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.ObjectReference.from(skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.Game.getFormEx(this.refrId));
                if (refr_2) {{
                    var base = refr_2.getBaseObject();
                    if (base) {{
                        _extensions_objectReferenceEx__WEBPACK_IMPORTED_MODULE_7__.ObjectReferenceEx.dealWithRef(refr_2, base);
                    }}
                    if (refId < 0xff000000) {{
                        _services_spApiInteractor__WEBPACK_IMPORTED_MODULE_13__.SpApiInteractor.getControllerInstance().lookupListener(_services_services_worldCleanerService__WEBPACK_IMPORTED_MODULE_14__.WorldCleanerService).modWcProtection(refId, 1);
                        (0,skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.printConsole)("[SKYRP] FormView bind world ACHR 0x" + refId.toString(16));
                    }}
                }}
            }}
        }}""".replace("\n", nl)

    if old_bind not in text:
        raise SystemExit(f"bind block not found in {path}")
    text = text.replace(old_bind, new_bind, 1)

    old_destroy_tail = (
        "                if (ac) {"
        + nl
        + "                    skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.TESModPlatform.setWeaponDrawnMode(ac, -1);"
        + nl
        + "                }"
        + nl
        + "            }"
        + nl
        + "        });"
        + nl
        + "        this.localImmortal = false;"
    )
    # Only patch FormView.destroy — unique enough with setWeaponDrawnMode nearby
    idx = text.find(
        "FormView.prototype.destroy = function ()"
    )
    if idx < 0:
        raise SystemExit("destroy not found")
    # Find the first occurrence of old_destroy_tail after destroy
    sub = text[idx : idx + 2500]
    if old_destroy_tail not in sub:
        raise SystemExit("destroy tail not found near FormView.destroy")
    new_destroy_tail = (
        "                if (ac) {"
        + nl
        + "                    skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.TESModPlatform.setWeaponDrawnMode(ac, -1);"
        + nl
        + "                }"
        + nl
        + "            }"
        + nl
        + f"            else if (refrId > 0 && refrId < 0xff000000) {{ /* {MARKER} */ try {{ _services_spApiInteractor__WEBPACK_IMPORTED_MODULE_13__.SpApiInteractor.getControllerInstance().lookupListener(_services_services_worldCleanerService__WEBPACK_IMPORTED_MODULE_14__.WorldCleanerService).modWcProtection(refrId, -1); }} catch (_e) {{}} }}"
        + nl
        + "        });"
        + nl
        + "        this.localImmortal = false;"
    )
    text = text[:idx] + sub.replace(old_destroy_tail, new_destroy_tail, 1) + text[idx + 2500 :]

    old_wc = (
        "        if (actor.isDead() && actorId < 0xff000000) {"
        + nl
        + "            actor.blockActivation(true);"
        + nl
        + "            return;"
        + nl
        + "        }"
        + nl
        + "        var pos = _extensions_objectReferenceEx__WEBPACK_IMPORTED_MODULE_1__.ObjectReferenceEx.getPos(actor);"
    )
    new_wc = (
        "        if (actor.isDead() && actorId < 0xff000000) {"
        + nl
        + "            actor.blockActivation(true);"
        + nl
        + "            return;"
        + nl
        + "        }"
        + nl
        + f'        /* {MARKER} */ if (actorId < 0xff000000 && !actor.isDead()) {{ try {{ var _crowsCell = actor.getParentCell(); if (!_crowsCell || _crowsCell.isInterior()) {{ return; }} }} catch (_crowsWcErr) {{ return; }} }}'
        + nl
        + "        var pos = _extensions_objectReferenceEx__WEBPACK_IMPORTED_MODULE_1__.ObjectReferenceEx.getPos(actor);"
    )
    if old_wc not in text:
        raise SystemExit(f"worldcleaner block not found in {path}")
    text = text.replace(old_wc, new_wc, 1)

    path.write_text(text, encoding="utf-8", newline="")
    print("patched", path, "markers", text.count(MARKER))


def main() -> None:
    paths = [Path(p) for p in sys.argv[1:]]
    if not paths:
        root = Path(r"c:\Projeto SKYRP")
        paths = [
            root / "runtime/client-staging/Data/Platform/Plugins/skymp5-client.js",
            Path.home()
            / "AppData/Local/CrowsRP/ClientProfile/official/current/Data/Platform/Plugins/skymp5-client.js",
        ]
    for p in paths:
        if p.is_file():
            patch(p)
        else:
            print("skip missing", p)


if __name__ == "__main__":
    main()
