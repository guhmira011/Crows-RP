"""InventoryQueryService — leitura do inventário autoritativo (PostgreSQL)."""

from __future__ import annotations

import logging
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.inventory.protocol import GameInventoryAdapter
from app.adapters.inventory.skymp import is_character_online
from app.core.security_utils import utcnow
from app.domain.inventory.entities import InventoryItemInstance, InventorySnapshot
from app.domain.inventory.enums import InventorySnapshotSource
from app.models import Character, EngineProfile
from app.services.inventory.catalog import ItemCatalogService
from app.services.inventory.store import AuthoritativeInventoryStore

logger = logging.getLogger(__name__)


class InventoryQueryService:
    def __init__(
        self,
        db: AsyncSession,
        redis: Any,
        adapter: GameInventoryAdapter,
        catalog: ItemCatalogService | None = None,
    ) -> None:
        self._db = db
        self._redis = redis
        self._adapter = adapter
        self._catalog = catalog or ItemCatalogService(db)
        self._store = AuthoritativeInventoryStore(db)

    async def get_character_inventory(
        self,
        character_id: UUID,
        *,
        prefer_live: bool = True,
        q: str | None = None,
    ) -> InventorySnapshot:
        character = await self._db.get(Character, character_id)
        if character is None:
            raise LookupError("CHARACTER_NOT_FOUND")

        profile = await self._db.scalar(
            select(EngineProfile).where(EngineProfile.character_id == character_id)
        )
        profile_id = int(profile.profile_id) if profile else None
        online = await is_character_online(self._redis, character_id)

        entries = await self._store.list_entries(character_id)
        items: list[InventoryItemInstance] = []
        for row in entries:
            catalog_item = await self._catalog.resolve(int(row.base_id), plugin_name=row.plugin_name)
            items.append(
                InventoryItemInstance(
                    base_id=int(row.base_id),
                    quantity=int(row.quantity),
                    plugin_name=row.plugin_name,
                    editor_id=row.editor_id or catalog_item.editor_id,
                    display_name=catalog_item.display_name,
                    reserved_quantity=int(row.reserved_quantity or 0),
                    metadata={
                        "canonicalId": row.canonical_item_id,
                        "unknown": catalog_item.is_unknown,
                    },
                )
            )

        snapshot = InventorySnapshot(
            character_id=character_id,
            revision=len(entries),
            items=items,
            source=InventorySnapshotSource.AUTHORITATIVE,
            profile_id=profile_id,
            captured_at=utcnow(),
            online=online,
            metadata={
                "capabilities": self._adapter.get_capabilities().as_dict(),
                "preferLiveIgnored": prefer_live,
                "note": "Inventário autoritativo (PostgreSQL). SkyMP é apenas projeção.",
            },
        )
        return self._filter_snapshot(snapshot, q)

    def _filter_snapshot(self, snapshot: InventorySnapshot, q: str | None) -> InventorySnapshot:
        if not q or not q.strip():
            return snapshot
        needle = q.strip().lower().removeprefix("0x")
        filtered = []
        for item in snapshot.items:
            hay = " ".join(
                str(x)
                for x in (
                    item.display_name,
                    item.editor_id,
                    item.plugin_name,
                    item.base_id,
                    f"{item.base_id:08x}",
                    (item.metadata or {}).get("canonicalId"),
                )
                if x is not None
            ).lower()
            if needle in hay:
                filtered.append(item)
        snapshot.items = filtered
        return snapshot
