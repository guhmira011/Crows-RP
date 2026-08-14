"""Merge: generated catalog + manual overrides → effective catalog."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.domain.inventory.item_matching import canonical_item_id, coerce_base_id, parse_canonical_item_id
from app.domain.inventory.record_types import (
    DEFAULT_BASE_PLUGINS,
    INVENTORY_RECORD_TYPES,
    RECORD_TYPE_TO_CATEGORY,
    REQUIRED_BASE_ITEMS,
)

DATA_DIR = Path(__file__).resolve().parents[1] / "data"
GENERATED_PATH = DATA_DIR / "generated" / "item_catalog.generated.json"
OVERRIDES_PATH = DATA_DIR / "item_catalog.overrides.json"
PLUGINS_PATH = DATA_DIR / "item_catalog.plugins.json"
EFFECTIVE_PATH = DATA_DIR / "generated" / "item_catalog.effective.json"


def _read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def load_plugins_allowlist(path: Path | None = None) -> list[str]:
    p = path or PLUGINS_PATH
    if not p.exists():
        return list(DEFAULT_BASE_PLUGINS)
    raw = _read_json(p)
    if isinstance(raw, dict):
        plugins = raw.get("plugins") or []
    elif isinstance(raw, list):
        plugins = raw
    else:
        plugins = []
    out = [str(x).strip() for x in plugins if str(x).strip()]
    return out or list(DEFAULT_BASE_PLUGINS)


def load_overrides(path: Path | None = None) -> dict[str, dict[str, Any]]:
    p = path or OVERRIDES_PATH
    if not p.exists():
        return {}
    raw = _read_json(p)
    if not isinstance(raw, dict):
        return {}
    # Allow either {"overrides": {...}} or flat map
    if "overrides" in raw and isinstance(raw["overrides"], dict):
        raw = raw["overrides"]
    out: dict[str, dict[str, Any]] = {}
    for key, val in raw.items():
        if not isinstance(val, dict):
            continue
        try:
            plugin, local = parse_canonical_item_id(str(key))
            cid = canonical_item_id(plugin, local)
        except (TypeError, ValueError):
            continue
        out[cid] = val
    return out


def load_generated_catalog(path: Path | None = None) -> dict[str, Any] | None:
    p = path or GENERATED_PATH
    if not p.exists():
        return None
    raw = _read_json(p)
    if not isinstance(raw, dict) or not isinstance(raw.get("items"), list):
        raise ValueError(f"catálogo gerado inválido: {p}")
    return raw


def _apply_override(item: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    merged = dict(item)
    field_map = {
        "enabled": "enabled",
        "discovered": "discovered",
        "tradeable": "tradeable",
        "tradable": "tradeable",
        "droppable": "droppable",
        "sellable": "sellable",
        "buyable": "buyable",
        "stackable": "stackable",
        "quest_item": "quest_item",
        "questItem": "quest_item",
        "name": "name",
        "display_name": "name",
        "editor_id": "editor_id",
        "editorId": "editor_id",
        "weight": "weight",
        "value": "value",
        "base_value": "value",
        "baseValue": "value",
        "record_type": "record_type",
        "item_type": "record_type",
        "admin_only": "admin_only",
        "adminOnly": "admin_only",
        "max_stack": "max_stack",
        "maxStack": "max_stack",
        "allowed_sources": "allowed_sources",
        "allowedSources": "allowed_sources",
        "disabled_reason": "disabled_reason",
    }
    for src, dst in field_map.items():
        if src in override and override[src] is not None:
            merged[dst] = override[src]
    return merged


def merge_catalog(
    *,
    generated: dict[str, Any] | None = None,
    overrides: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    generated = generated if generated is not None else load_generated_catalog()
    overrides = overrides if overrides is not None else load_overrides()

    by_id: dict[str, dict[str, Any]] = {}
    if generated and isinstance(generated.get("items"), list):
        for row in generated["items"]:
            if not isinstance(row, dict):
                continue
            cid = str(row.get("canonical_id") or "").strip()
            if not cid:
                continue
            by_id[cid] = dict(row)
    elif generated is None:
        raise FileNotFoundError(
            f"catálogo gerado ausente: {GENERATED_PATH}. Rode generate-item-catalog."
        )

    overrides_applied = 0
    for cid, ov in (overrides or {}).items():
        if cid in by_id:
            by_id[cid] = _apply_override(by_id[cid], ov)
            overrides_applied += 1
        else:
            plugin, local = parse_canonical_item_id(cid)
            stub = {
                "canonical_id": cid,
                "plugin": plugin,
                "local_form_id": f"{local:08X}",
                "base_id": local,
                "record_type": str(ov.get("record_type") or ov.get("item_type") or "MISC"),
                "editor_id": ov.get("editor_id") or ov.get("editorId"),
                "name": str(ov.get("name") or ov.get("display_name") or cid),
                "discovered": bool(ov.get("discovered", True)),
                "enabled": bool(ov.get("enabled", False)),
                "stackable": bool(ov.get("stackable", True)),
                "tradeable": bool(ov.get("tradeable", ov.get("tradable", True))),
                "droppable": bool(ov.get("droppable", True)),
                "sellable": bool(ov.get("sellable", True)),
                "buyable": bool(ov.get("buyable", True)),
                "quest_item": bool(ov.get("quest_item", ov.get("questItem", False))),
                "playable": bool(ov.get("playable", True)),
            }
            by_id[cid] = _apply_override(stub, ov)
            overrides_applied += 1

    items = sorted(by_id.values(), key=lambda x: (x.get("plugin") or "", x.get("local_form_id") or ""))
    plugins = list((generated or {}).get("plugins") or load_plugins_allowlist())
    stats = {
        "discovered": sum(1 for i in items if i.get("discovered", True)),
        "enabled": sum(1 for i in items if i.get("enabled")),
        "disabled": sum(1 for i in items if not i.get("enabled")),
        "overrides_applied": overrides_applied,
        "by_record_type": {},
    }
    for i in items:
        rt = str(i.get("record_type") or "MISC")
        stats["by_record_type"][rt] = int(stats["by_record_type"].get(rt, 0)) + 1

    root = {
        "schema_version": int((generated or {}).get("schema_version") or 1),
        "generated_at": (generated or {}).get("generated_at") or datetime.now(timezone.utc).isoformat(),
        "merged_at": datetime.now(timezone.utc).isoformat(),
        "plugins": plugins,
        "source_catalog_sha256": (generated or {}).get("catalog_sha256"),
        "stats": stats,
        "items": items,
    }
    root["catalog_sha256"] = compute_items_sha256(items)
    return root


def compute_items_sha256(items: list[dict[str, Any]]) -> str:
    payload = json.dumps(items, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def write_effective_catalog(root: dict[str, Any], path: Path | None = None) -> Path:
    out = path or EFFECTIVE_PATH
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(root, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return out


def validate_catalog(root: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    items = root.get("items")
    if not isinstance(items, list):
        return ["items must be a list"]
    seen: set[str] = set()
    for idx, row in enumerate(items):
        if not isinstance(row, dict):
            errors.append(f"items[{idx}] not an object")
            continue
        cid = str(row.get("canonical_id") or "")
        if not cid:
            errors.append(f"items[{idx}] missing canonical_id")
            continue
        if cid in seen:
            errors.append(f"duplicate canonical_id: {cid}")
        seen.add(cid)
        try:
            plugin, local = parse_canonical_item_id(cid)
            if local <= 0:
                errors.append(f"invalid form id: {cid}")
            if not plugin.lower().endswith((".esm", ".esp", ".esl")):
                errors.append(f"invalid plugin name: {plugin}")
        except (TypeError, ValueError) as exc:
            errors.append(f"invalid canonical_id {cid}: {exc}")
        rt = str(row.get("record_type") or "")
        if rt and rt not in INVENTORY_RECORD_TYPES:
            errors.append(f"unknown record_type for {cid}: {rt}")
        if not row.get("name"):
            errors.append(f"missing name: {cid}")
    for required in REQUIRED_BASE_ITEMS:
        if required not in seen:
            errors.append(f"missing required base item: {required}")
    # Broken overrides: keys that fail parse are already skipped; check override file separately
    return errors


def item_to_admin_row(item: dict[str, Any]) -> dict[str, Any]:
    base_id = int(item.get("base_id") or coerce_base_id(item.get("local_form_id") or "1"))
    form_id = str(item.get("local_form_id") or f"{base_id:08X}").upper()
    rt = str(item.get("record_type") or "MISC")
    return {
        "id": form_id,
        "baseId": base_id,
        "name": str(item.get("name") or item.get("canonical_id")),
        "category": RECORD_TYPE_TO_CATEGORY.get(rt, rt.title()),
        "plugin": str(item.get("plugin") or "Skyrim.esm"),
        "editorId": item.get("editor_id") or item.get("editorId"),
        "canonicalId": item.get("canonical_id"),
        "recordType": rt,
        "enabled": bool(item.get("enabled", False)),
        "discovered": bool(item.get("discovered", True)),
        "stackable": bool(item.get("stackable", True)),
        "maxStack": item.get("max_stack") or item.get("maxStack"),
        "tradeable": bool(item.get("tradeable", item.get("tradable", True))),
        "droppable": bool(item.get("droppable", True)),
        "sellable": bool(item.get("sellable", True)),
        "buyable": bool(item.get("buyable", True)),
        "questItem": bool(item.get("quest_item", item.get("questItem", False))),
        "weight": item.get("weight"),
        "baseValue": item.get("value") or item.get("base_value") or item.get("baseValue"),
        "allowedSources": item.get("allowed_sources") or item.get("allowedSources"),
        "playable": item.get("playable"),
        "disabledReason": item.get("disabled_reason"),
    }
