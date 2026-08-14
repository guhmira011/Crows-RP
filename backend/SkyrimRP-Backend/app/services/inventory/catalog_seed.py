"""Seed idempotente do catálogo efetivo → InventoryItemCatalog (ItemDefinition)."""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ids import new_uuid7
from app.domain.inventory.item_matching import canonical_item_id, coerce_base_id
from app.domain.inventory.record_types import RECORD_TYPE_TO_CATEGORY
from app.models.inventory import InventoryItemCatalog
from app.services.item_catalog_merge import item_to_admin_row, merge_catalog


async def seed_item_catalog(
    db: AsyncSession,
    *,
    effective: dict[str, Any] | None = None,
    mark_missing_undiscovered: bool = True,
) -> dict[str, int]:
    root = effective or merge_catalog()
    items = list(root.get("items") or [])
    catalog_sha = str(root.get("catalog_sha256") or "")
    generation = str(root.get("generated_at") or root.get("merged_at") or "")

    existing_rows = (await db.scalars(select(InventoryItemCatalog))).all()
    by_canonical: dict[str, InventoryItemCatalog] = {}
    for row in existing_rows:
        cid = row.canonical_id or canonical_item_id(row.plugin_name, int(row.base_id))
        by_canonical[cid] = row

    seen: set[str] = set()
    inserted = updated = 0

    for raw in items:
        if not isinstance(raw, dict):
            continue
        admin = item_to_admin_row(raw)
        cid = str(admin.get("canonicalId") or "")
        if not cid:
            continue
        seen.add(cid)
        plugin = str(admin["plugin"])
        base_id = int(admin["baseId"])
        display_name = str(admin["name"])
        editor_id = admin.get("editorId")
        record_type = str(raw.get("record_type") or "")
        item_type = RECORD_TYPE_TO_CATEGORY.get(record_type, admin.get("category"))
        meta = {
            "recordType": record_type,
            "discovered": bool(raw.get("discovered", True)),
            "playable": raw.get("playable"),
            "disabledReason": raw.get("disabled_reason"),
            "keywords": raw.get("keywords"),
            "catalogSha256": catalog_sha,
            "catalogGeneration": generation,
            "localFormId": admin["id"],
        }
        flags = {
            "weight": admin.get("weight"),
            "base_value": admin.get("baseValue"),
            "stackable": bool(admin.get("stackable", True)),
            "max_stack": admin.get("maxStack"),
            "tradable": bool(admin.get("tradeable", True)),
            "sellable": bool(admin.get("sellable", True)),
            "droppable": bool(admin.get("droppable", True)),
            "buyable": bool(admin.get("buyable", True)),
            "quest_item": bool(admin.get("questItem", False)),
            "enabled": bool(admin.get("enabled", False)),
            "allowed_sources": admin.get("allowedSources"),
            "metadata": meta,
            "discovered": bool(raw.get("discovered", True)),
            "record_type": record_type or None,
            "local_form_id": int(base_id) & 0x00FFFFFF,
            "catalog_generation": generation or None,
        }

        row = by_canonical.get(cid)
        if row is None:
            row = InventoryItemCatalog(
                id=new_uuid7(),
                base_id=base_id,
                plugin_name=plugin,
                editor_id=editor_id,
                display_name=display_name,
                item_type=item_type,
                weight=flags["weight"],
                base_value=flags["base_value"],
                stackable=flags["stackable"],
                max_stack=flags["max_stack"],
                tradable=flags["tradable"],
                sellable=flags["sellable"],
                droppable=flags["droppable"],
                buyable=flags["buyable"],
                quest_item=flags["quest_item"],
                admin_only=False,
                enabled=flags["enabled"],
                canonical_id=cid,
                allowed_sources=flags["allowed_sources"],
                metadata_json=flags["metadata"],
                discovered=flags["discovered"],
                record_type=flags["record_type"],
                local_form_id=flags["local_form_id"],
                catalog_generation=flags["catalog_generation"],
            )
            db.add(row)
            by_canonical[cid] = row
            inserted += 1
        else:
            row.display_name = display_name
            row.editor_id = editor_id
            row.item_type = item_type
            row.canonical_id = cid
            row.plugin_name = plugin
            row.base_id = base_id
            row.weight = flags["weight"]
            row.base_value = flags["base_value"]
            row.stackable = flags["stackable"]
            row.max_stack = flags["max_stack"]
            row.tradable = flags["tradable"]
            row.sellable = flags["sellable"]
            row.droppable = flags["droppable"]
            row.buyable = flags["buyable"]
            row.quest_item = flags["quest_item"]
            row.enabled = flags["enabled"]
            row.allowed_sources = flags["allowed_sources"]
            row.metadata_json = flags["metadata"]
            if hasattr(row, "discovered"):
                row.discovered = flags["discovered"]
            if hasattr(row, "record_type"):
                row.record_type = flags["record_type"]
            if hasattr(row, "local_form_id"):
                row.local_form_id = flags["local_form_id"]
            if hasattr(row, "catalog_generation"):
                row.catalog_generation = flags["catalog_generation"]
            updated += 1

    deactivated = 0
    if mark_missing_undiscovered:
        for cid, row in by_canonical.items():
            if cid in seen:
                continue
            # Preserve historical rows used by inventory/trade/ledger — never delete.
            if hasattr(row, "discovered"):
                row.discovered = False
            row.enabled = False
            meta = dict(row.metadata_json or {})
            meta["discovered"] = False
            meta["removedFromCatalog"] = True
            meta["catalogSha256"] = catalog_sha
            row.metadata_json = meta
            deactivated += 1

    await db.commit()
    return {
        "inserted": inserted,
        "updated": updated,
        "deactivated": deactivated,
        "total": len(seen),
    }


def coerce_seed_base_id(value: Any) -> int:
    return coerce_base_id(value)
