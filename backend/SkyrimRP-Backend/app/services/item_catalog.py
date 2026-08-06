"""Catálogo pesquisável de itens vanilla (Skyrim SE) para admin give-item."""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any


@lru_cache(maxsize=1)
def load_item_catalog() -> list[dict[str, Any]]:
    path = Path(__file__).resolve().parent.parent / "data" / "item_catalog.json"
    raw = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(raw, list):
        return []
    out: list[dict[str, Any]] = []
    seen: set[int] = set()
    for row in raw:
        if not isinstance(row, dict):
            continue
        try:
            base_id = int(row.get("baseId") or 0)
        except (TypeError, ValueError):
            continue
        if base_id <= 0 or base_id in seen:
            continue
        seen.add(base_id)
        form_id = str(row.get("id") or f"{base_id:08X}").upper().removeprefix("0X")
        if len(form_id) < 8:
            form_id = form_id.zfill(8)
        out.append(
            {
                "id": form_id,
                "baseId": base_id,
                "name": str(row.get("name") or f"Item {form_id}"),
                "category": str(row.get("category") or "Misc"),
            }
        )
    out.sort(key=lambda x: (x["category"], x["name"].lower()))
    return out


def search_item_catalog(q: str | None = None, *, limit: int = 200) -> list[dict[str, Any]]:
    items = load_item_catalog()
    if not q or not q.strip():
        return items[:limit]
    needle = q.strip().lower()
    needle_hex = needle.removeprefix("0x")
    matched: list[dict[str, Any]] = []
    for item in items:
        hay = f"{item['name']} {item['id']} {item['baseId']} {item['category']}".lower()
        if needle in hay or needle_hex in item["id"].lower():
            matched.append(item)
            if len(matched) >= limit:
                break
    return matched
