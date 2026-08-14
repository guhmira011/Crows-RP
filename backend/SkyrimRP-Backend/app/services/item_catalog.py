"""Catálogo pesquisável de itens (generated + overrides, com fallback legado)."""

from __future__ import annotations

from functools import lru_cache
from typing import Any

from app.services.item_catalog_merge import (
    item_to_admin_row,
    load_generated_catalog,
    merge_catalog,
)


@lru_cache(maxsize=1)
def load_item_catalog() -> tuple[dict[str, Any], ...]:
    """Carrega catálogo efetivo (generated ∪ overrides) ou legado."""
    root = merge_catalog()
    rows = [item_to_admin_row(item) for item in root.get("items") or []]
    rows.sort(key=lambda x: (x.get("category") or "", (x.get("name") or "").lower()))
    return tuple(rows)


def reload_item_catalog() -> None:
    """Invalida cache em memória após seed/regeneração."""
    load_item_catalog.cache_clear()


def get_catalog_meta() -> dict[str, Any]:
    generated = load_generated_catalog()
    root = merge_catalog(generated=generated)
    return {
        "schema_version": root.get("schema_version"),
        "catalog_sha256": root.get("catalog_sha256"),
        "source_catalog_sha256": root.get("source_catalog_sha256"),
        "plugins": root.get("plugins"),
        "stats": root.get("stats"),
        "generated_at": root.get("generated_at"),
        "merged_at": root.get("merged_at"),
        "has_generated": generated is not None,
    }


def search_item_catalog(
    q: str | None = None,
    *,
    limit: int = 200,
    plugin: str | None = None,
    record_type: str | None = None,
    enabled: bool | None = None,
    tradeable: bool | None = None,
) -> list[dict[str, Any]]:
    items = list(load_item_catalog())
    if plugin:
        plug = plugin.strip().lower()
        items = [i for i in items if str(i.get("plugin") or "").lower() == plug]
    if record_type:
        rt = record_type.strip().upper()
        items = [i for i in items if str(i.get("recordType") or "").upper() == rt]
    if enabled is not None:
        items = [i for i in items if bool(i.get("enabled")) is enabled]
    if tradeable is not None:
        items = [i for i in items if bool(i.get("tradeable")) is tradeable]
    if not q or not q.strip():
        return items[:limit]
    needle = q.strip().lower()
    needle_hex = needle.removeprefix("0x")
    matched: list[dict[str, Any]] = []
    for item in items:
        hay = (
            f"{item.get('name')} {item.get('id')} {item.get('baseId')} "
            f"{item.get('category')} {item.get('canonicalId')} {item.get('editorId')} "
            f"{item.get('plugin')} {item.get('recordType')}"
        ).lower()
        if needle in hay or needle_hex in str(item.get("id") or "").lower():
            matched.append(item)
            if len(matched) >= limit:
                break
    return matched


def get_item_by_canonical_id(canonical_id: str) -> dict[str, Any] | None:
    want = canonical_id.strip()
    for item in load_item_catalog():
        if str(item.get("canonicalId") or "") == want:
            return item
    return None
