"""ItemCatalogService — whitelist server-side de ItemDefinition."""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ids import new_uuid7
from app.domain.inventory.entities import InventoryItem
from app.domain.inventory.enums import InventoryTransactionType
from app.domain.inventory.errors import (
    ITEM_DISABLED,
    ITEM_NOT_REGISTERED,
    ITEM_NOT_TRADEABLE,
    ITEM_SOURCE_NOT_ALLOWED,
    STACK_LIMIT,
    InventoryError,
)
from app.domain.inventory.item_matching import (
    DEFAULT_PLUGIN,
    NormalizedItemReference,
    canonical_item_id,
    normalize_item_reference,
)
from app.models.inventory import InventoryItemCatalog
from app.services.item_catalog import load_item_catalog, search_item_catalog


def format_unknown_item_name(base_id: int) -> str:
    return f"Unknown Item — baseId 0x{base_id:08X}"


def _memory_item(row: dict[str, Any]) -> InventoryItem:
    base_id = int(row["baseId"])
    plugin = str(row.get("plugin") or row.get("pluginName") or DEFAULT_PLUGIN)
    enabled = bool(row.get("enabled", True))
    return InventoryItem(
        base_id=base_id,
        plugin_name=plugin,
        editor_id=row.get("editorId") or row.get("editor_id"),
        display_name=str(row["name"]),
        item_type=str(row.get("category") or row.get("itemType") or row.get("recordType") or "Misc"),
        weight=float(row["weight"]) if row.get("weight") is not None else None,
        base_value=int(row["baseValue"]) if row.get("baseValue") is not None else None,
        stackable=bool(row.get("stackable", True)),
        max_stack=int(row["maxStack"]) if row.get("maxStack") is not None else None,
        tradable=bool(row.get("tradeable", row.get("tradable", True))),
        sellable=bool(row.get("sellable", True)),
        droppable=bool(row.get("droppable", True)),
        buyable=bool(row.get("buyable", True)),
        quest_item=bool(row.get("questItem", False)),
        admin_only=bool(row.get("adminOnly", False)),
        enabled=enabled,
        allowed_sources=list(row["allowedSources"]) if row.get("allowedSources") else None,
        metadata={
            "formId": row.get("id"),
            "canonicalId": canonical_item_id(plugin, base_id),
            "recordType": row.get("recordType"),
            "discovered": row.get("discovered", True),
        },
    )


def _row_to_item(row: InventoryItemCatalog) -> InventoryItem:
    return InventoryItem(
        base_id=int(row.base_id),
        plugin_name=row.plugin_name,
        editor_id=row.editor_id,
        display_name=row.display_name,
        item_type=row.item_type,
        weight=row.weight,
        base_value=row.base_value,
        stackable=row.stackable,
        max_stack=row.max_stack,
        tradable=row.tradable,
        sellable=row.sellable,
        droppable=row.droppable,
        buyable=bool(getattr(row, "buyable", True)),
        quest_item=bool(getattr(row, "quest_item", False)),
        admin_only=row.admin_only,
        enabled=bool(getattr(row, "enabled", True)),
        allowed_sources=list(row.allowed_sources) if getattr(row, "allowed_sources", None) else None,
        metadata=dict(row.metadata_json or {}),
    )


class ItemCatalogService:
    """Catálogo híbrido: JSON versionado (enabled whitelist) + tabela PostgreSQL (overrides)."""

    def __init__(self, db: AsyncSession | None = None) -> None:
        self._db = db

    def resolve_from_memory(self, base_id: int, *, plugin_name: str | None = None) -> InventoryItem:
        want = canonical_item_id(plugin_name, int(base_id))
        for row in load_item_catalog():
            item = _memory_item(row)
            if item.canonical_id == want:
                return item
            # Compat: match local form id only when plugin is Skyrim.esm / unspecified
            if int(row["baseId"]) == int(base_id) and (
                not plugin_name
                or str(row.get("plugin") or DEFAULT_PLUGIN).lower() == (plugin_name or DEFAULT_PLUGIN).lower()
            ):
                return item
        return InventoryItem(
            base_id=int(base_id),
            plugin_name=plugin_name,
            display_name=format_unknown_item_name(int(base_id)),
            item_type="Unknown",
            enabled=False,
            metadata={"unknown": True},
        )

    async def resolve(self, base_id: int, *, plugin_name: str | None = None) -> InventoryItem:
        ref = normalize_item_reference(base_id=base_id, plugin_name=plugin_name)
        found = await self.resolve_item_definition(ref)
        if found is not None:
            return found
        return self.resolve_from_memory(ref.base_id, plugin_name=ref.plugin_name)

    async def resolve_item_definition(self, ref: NormalizedItemReference) -> InventoryItem | None:
        if self._db is not None:
            stmt = select(InventoryItemCatalog).where(InventoryItemCatalog.base_id == int(ref.base_id))
            if ref.plugin_name:
                stmt = stmt.where(InventoryItemCatalog.plugin_name == ref.plugin)
            row = await self._db.scalar(stmt.limit(1))
            if row is None and getattr(InventoryItemCatalog, "canonical_id", None) is not None:
                row = await self._db.scalar(
                    select(InventoryItemCatalog)
                    .where(InventoryItemCatalog.canonical_id == ref.canonical_id)
                    .limit(1)
                )
            if row is not None:
                return _row_to_item(row)
        mem = self.resolve_from_memory(ref.base_id, plugin_name=ref.plugin_name)
        if mem.is_unknown:
            return None
        return mem

    async def validate_item_definition(
        self,
        ref: NormalizedItemReference,
        *,
        source: InventoryTransactionType | str | None = None,
        quantity: int | None = None,
    ) -> InventoryItem:
        item = await self.resolve_item_definition(ref)
        if item is None or item.is_unknown:
            raise InventoryError(ITEM_NOT_REGISTERED, f"Item {ref.canonical_id} não está no catálogo")
        if not item.enabled:
            raise InventoryError(ITEM_DISABLED, f"Item {ref.canonical_id} está desabilitado")
        src = None
        if source:
            src = source.value if isinstance(source, InventoryTransactionType) else str(source)
        if src in {"TRADE", "PLAYER_TRADE"} and (not item.tradable or item.quest_item):
            raise InventoryError(ITEM_NOT_TRADEABLE, f"Item {ref.canonical_id} não é negociável")
        if src and item.allowed_sources:
            if src not in item.allowed_sources:
                raise InventoryError(
                    ITEM_SOURCE_NOT_ALLOWED,
                    f"Item {ref.canonical_id} não permitido para origem {src}",
                )
        if quantity is not None and item.max_stack is not None and quantity > int(item.max_stack):
            raise InventoryError(STACK_LIMIT, f"Quantidade excede max_stack={item.max_stack}")
        return item

    def search(
        self,
        q: str | None = None,
        *,
        limit: int = 200,
        plugin: str | None = None,
        record_type: str | None = None,
        enabled: bool | None = None,
        tradeable: bool | None = None,
    ) -> list[dict[str, Any]]:
        return search_item_catalog(
            q,
            limit=limit,
            plugin=plugin,
            record_type=record_type,
            enabled=enabled,
            tradeable=tradeable,
        )

    async def upsert_entry(
        self,
        *,
        base_id: int,
        display_name: str,
        plugin_name: str = DEFAULT_PLUGIN,
        editor_id: str | None = None,
        item_type: str | None = None,
        **flags: Any,
    ) -> InventoryItemCatalog:
        if self._db is None:
            raise RuntimeError("ItemCatalogService sem sessão DB")
        canonical = canonical_item_id(plugin_name, base_id)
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
            existing.canonical_id = canonical
            for key in (
                "weight",
                "base_value",
                "stackable",
                "max_stack",
                "tradable",
                "sellable",
                "droppable",
                "buyable",
                "quest_item",
                "admin_only",
                "enabled",
                "discovered",
                "record_type",
                "local_form_id",
                "catalog_generation",
            ):
                if key in flags and flags[key] is not None:
                    setattr(existing, key, flags[key])
            if "allowed_sources" in flags:
                existing.allowed_sources = flags["allowed_sources"]
            if "metadata" in flags:
                existing.metadata_json = flags["metadata"]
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
            max_stack=flags.get("max_stack"),
            tradable=bool(flags.get("tradable", True)),
            sellable=bool(flags.get("sellable", True)),
            droppable=bool(flags.get("droppable", True)),
            buyable=bool(flags.get("buyable", True)),
            quest_item=bool(flags.get("quest_item", False)),
            admin_only=bool(flags.get("admin_only", False)),
            enabled=bool(flags.get("enabled", False)),
            canonical_id=canonical,
            allowed_sources=flags.get("allowed_sources"),
            metadata_json=flags.get("metadata"),
            discovered=bool(flags.get("discovered", True)),
            record_type=flags.get("record_type"),
            local_form_id=flags.get("local_form_id"),
            catalog_generation=flags.get("catalog_generation"),
        )
        self._db.add(row)
        return row
