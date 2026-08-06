"""ItemCatalogService — resolução de itens por baseId/plugin/editorId."""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ids import new_uuid7
from app.domain.inventory.entities import InventoryItem
from app.models.inventory import InventoryItemCatalog
from app.services.item_catalog import load_item_catalog, search_item_catalog


def format_unknown_item_name(base_id: int) -> str:
    return f"Unknown Item — baseId 0x{base_id:08X}"


class ItemCatalogService:
    """Catálogo híbrido: JSON seed + tabela PostgreSQL (quando populada)."""

    def __init__(self, db: AsyncSession | None = None) -> None:
        self._db = db

    def resolve_from_memory(self, base_id: int) -> InventoryItem:
        for row in load_item_catalog():
            if int(row["baseId"]) == int(base_id):
                return InventoryItem(
                    base_id=base_id,
                    plugin_name="Skyrim.esm",
                    editor_id=None,
                    display_name=str(row["name"]),
                    item_type=str(row.get("category") or "Misc"),
                    metadata={"formId": row.get("id")},
                )
        return InventoryItem(
            base_id=base_id,
            plugin_name=None,
            display_name=format_unknown_item_name(base_id),
            item_type="Unknown",
            metadata={"unknown": True},
        )

    async def resolve(self, base_id: int, *, plugin_name: str | None = None) -> InventoryItem:
        if self._db is not None:
            stmt = select(InventoryItemCatalog).where(InventoryItemCatalog.base_id == int(base_id))
            if plugin_name:
                stmt = stmt.where(InventoryItemCatalog.plugin_name == plugin_name)
            row = await self._db.scalar(stmt.limit(1))
            if row is not None:
                return InventoryItem(
                    base_id=int(row.base_id),
                    plugin_name=row.plugin_name,
                    editor_id=row.editor_id,
                    display_name=row.display_name,
                    item_type=row.item_type,
                    weight=row.weight,
                    base_value=row.base_value,
                    stackable=row.stackable,
                    tradable=row.tradable,
                    sellable=row.sellable,
                    droppable=row.droppable,
                    admin_only=row.admin_only,
                    metadata=dict(row.metadata_json or {}),
                )
        return self.resolve_from_memory(base_id)

    def search(self, q: str | None = None, *, limit: int = 200) -> list[dict[str, Any]]:
        return search_item_catalog(q, limit=limit)

    async def upsert_entry(
        self,
        *,
        base_id: int,
        display_name: str,
        plugin_name: str = "Skyrim.esm",
        editor_id: str | None = None,
        item_type: str | None = None,
        **flags: Any,
    ) -> InventoryItemCatalog:
        if self._db is None:
            raise RuntimeError("ItemCatalogService sem sessão DB")
        existing = await self._db.scalar(
            select(InventoryItemCatalog).where(
                InventoryItemCatalog.base_id == base_id,
                InventoryItemCatalog.plugin_name == plugin_name,
            )
        )
        if existing:
            existing.display_name = display_name
            existing.editor_id = editor_id
            existing.item_type = item_type
            for key in ("weight", "base_value", "stackable", "tradable", "sellable", "droppable", "admin_only"):
                if key in flags and flags[key] is not None:
                    setattr(existing, key if key != "base_value" else "base_value", flags[key])
            return existing
        row = InventoryItemCatalog(
            id=new_uuid7(),
            base_id=base_id,
            plugin_name=plugin_name,
            editor_id=editor_id,
            display_name=display_name,
            item_type=item_type,
            weight=flags.get("weight"),
            base_value=flags.get("base_value"),
            stackable=bool(flags.get("stackable", True)),
            tradable=bool(flags.get("tradable", True)),
            sellable=bool(flags.get("sellable", True)),
            droppable=bool(flags.get("droppable", True)),
            admin_only=bool(flags.get("admin_only", False)),
            metadata_json=flags.get("metadata"),
        )
        self._db.add(row)
        return row
