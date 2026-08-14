"""Apply SKYRP-WORLD-NPC patches to bundled skymp5-client.js.

V1: bind world ACHR + (mistakenly) skip WorldCleaner in interiors.
V2: remove interior skip + clean multiple actors per frame.

Interior skip caused client-side bandit ghosts when npcEnabled=false:
server has no MpActor, client keeps ESM ACHR, WorldCleaner refused to delete them.
"""
from __future__ import annotations

import sys
from pathlib import Path

MARKER = "SKYRP-WORLD-NPC"
MARKER_V2 = "SKYRP-WORLD-NPC-V2"

INTERIOR_SKIP = (
    f"/* {MARKER} */ if (actorId < 0xff000000 && !actor.isDead()) {{ "
    "try { var _crowsCell = actor.getParentCell(); "
    "if (!_crowsCell || _crowsCell.isInterior()) { return; } } "
    "catch (_crowsWcErr) { return; } }"
)
# Keep WC protection check as the only gate — FormView bind adds protection
# for server-owned ACHRs; unprotected interior vanilla gets cleaned.
INTERIOR_SKIP_REPLACEMENT = (
    f"/* {MARKER_V2} */ /* interior unprotected vanilla: allow WorldCleaner */"
)

WC_ON_UPDATE = (
    "    WorldCleanerService.prototype.onUpdate = function () {\r\n"
    "        this.processOneActor();\r\n"
    "    };"
)
WC_ON_UPDATE_LF = WC_ON_UPDATE.replace("\r\n", "\n")
WC_ON_UPDATE_V2 = (
    f"    WorldCleanerService.prototype.onUpdate = function () {{ /* {MARKER_V2} */\r\n"
    "        for (var _crowsWc = 0; _crowsWc < 16; _crowsWc++) this.processOneActor();\r\n"
    "    };"
)
WC_ON_UPDATE_V2_LF = WC_ON_UPDATE_V2.replace("\r\n", "\n")


def upgrade_v2(text: str, nl: str) -> str:
    """Remove interior skip + multi-clean per frame (idempotent)."""
    changed = False

    if INTERIOR_SKIP in text:
        text = text.replace(INTERIOR_SKIP, INTERIOR_SKIP_REPLACEMENT, 1)
        changed = True
        print("  removed interior WorldCleaner skip")
    elif MARKER_V2 in text and "allow WorldCleaner" in text:
        print("  interior skip already removed")
    else:
        # Fresh V1 never applied skip, or different formatting — try flex match
        needle = "if (!_crowsCell || _crowsCell.isInterior()) { return; }"
        if needle in text and MARKER_V2 not in text:
            raise SystemExit("interior skip present with unexpected formatting")

    on_upd = WC_ON_UPDATE if nl == "\r\n" else WC_ON_UPDATE_LF
    on_upd_v2 = WC_ON_UPDATE_V2 if nl == "\r\n" else WC_ON_UPDATE_V2_LF
    if MARKER_V2 in text and "for (var _crowsWc = 0" in text:
        print("  multi-clean onUpdate already present")
    elif on_upd in text:
        text = text.replace(on_upd, on_upd_v2, 1)
        changed = True
        print("  WorldCleaner onUpdate -> 16 actors/frame")
    else:
        print("  WARN: WorldCleaner onUpdate pattern not found")

    return text if changed or MARKER_V2 in text else text


def patch_v1_bind(text: str, nl: str) -> str:
    """Original FormView bind + destroy protection patches."""
    if MARKER in text:
        return text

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
        raise SystemExit("bind block not found")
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
    idx = text.find("FormView.prototype.destroy = function ()")
    if idx < 0:
        raise SystemExit("destroy not found")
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
    # V1 no longer injects interior skip — V2 multi-clean applied separately
    return text


def patch(path: Path) -> None:
    text = path.read_text(encoding="utf-8")
    nl = "\r\n" if "\r\n" in text else "\n"
    print("patching", path)

    if MARKER not in text:
        text = patch_v1_bind(text, nl)
        print("  applied V1 FormView bind")
    else:
        print("  V1 bind already present")

    text = upgrade_v2(text, nl)

    path.write_text(text, encoding="utf-8", newline="")
    print(
        "done",
        path.name,
        "WORLD-NPC",
        text.count(MARKER),
        "V2",
        text.count(MARKER_V2),
    )


def main() -> None:
    paths = [Path(p) for p in sys.argv[1:]]
    if not paths:
        root = Path(r"c:\Projeto SKYRP")
        paths = [
            root / "runtime/client-staging/Data/Platform/Plugins/skymp5-client.js",
            Path.home()
            / "AppData/Local/CrowsRP/ClientProfile/official/current/Data/Platform/Plugins/skymp5-client.js",
            Path(r"C:\Program Files (x86)\Steam\steamapps\common\Skyrim Special Edition\Data\Platform\Plugins\skymp5-client.js"),
        ]
    for p in paths:
        if p.is_file():
            patch(p)
        else:
            print("skip missing", p)


if __name__ == "__main__":
    main()
