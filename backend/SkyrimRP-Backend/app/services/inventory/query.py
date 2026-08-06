"""InventoryQueryService — leitura de inventário (online via adapter / offline via snapshot)."""

from __future__ import annotations

import logging
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.inventory.protocol import GameInventoryAdapter
from app.adapters.inventory.skymp import is_character_online
from app.core.ids import new_uuid7
from app.core.security_utils import utcnow
from app.domain.inventory.entities import InventoryItemInstance, InventorySnapshot
from app.domain.inventory.enums import InventorySnapshotSource
from app.models import Character, EngineProfile
from app.models.inventory import InventorySnapshotRow, InventorySnapshotSourceDb
from app.services.inventory.catalog import ItemCatalogService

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

        if prefer_live and online and profile_id is not None:
            try:
                game_snap = await self._adapter.get_inventory(profile_id)
                items = await self._enrich_entries(game_snap.entries)
                snapshot = InventorySnapshot(
                    character_id=character_id,
                    revision=await self._next_revision(character_id),
                    items=items,
                    source=InventorySnapshotSource.SKYMP_LIVE,
                    profile_id=profile_id,
                    actor_id=game_snap.actor_id,
                    captured_at=utcnow(),
                    online=True,
                    metadata={"capabilities": self._adapter.get_capabilities().as_dict()},
                )
                await self._persist_snapshot(snapshot)
                return self._filter_snapshot(snapshot, q)
            except Exception as exc:  # noqa: BLE001 — fallback para cache
                logger.warning(
                    "inventory.live_read_failed character=%s profile=%s err=%s",
                    character_id,
                    profile_id,
                    exc,
                )

        cached = await self._load_latest_snapshot(character_id)
        if cached is not None:
            cached.online = online
            return self._filter_snapshot(cached, q)

        return InventorySnapshot(
            character_id=character_id,
            revision=0,
            items=[],
            source=InventorySnapshotSource.EMPTY,
            profile_id=profile_id,
            captured_at=utcnow(),
            online=online,
            metadata={
                "note": (
                    "Sem snapshot em cache. Personagem offline ou leitura live indisponível."
                    if not online
                    else "Leitura live falhou e não há snapshot em cache."
                ),
                "capabilities": self._adapter.get_capabilities().as_dict(),
            },
        )

    async def _enrich_entries(self, entries: list[Any]) -> list[InventoryItemInstance]:
        items: list[InventoryItemInstance] = []
        for entry in entries:
            catalog_item = await self._catalog.resolve(int(entry.base_id))
            items.append(
                InventoryItemInstance(
                    base_id=int(entry.base_id),
                    quantity=int(entry.count),
                    plugin_name=catalog_item.plugin_name,
                    editor_id=catalog_item.editor_id,
                    display_name=catalog_item.display_name or entry.name,
                    worn=bool(entry.worn),
                    worn_left=bool(entry.worn_left),
                    health=entry.health,
                    enchantment_id=entry.enchantment_id,
                    metadata={
                        "unknown": catalog_item.is_unknown,
                        "extra": dict(getattr(entry, "extra", {}) or {}),
                    },
                )
            )
        return items

    async def _load_latest_snapshot(self, character_id: UUID) -> InventorySnapshot | None:
        row = await self._db.scalar(
            select(InventorySnapshotRow)
            .where(InventorySnapshotRow.character_id == character_id)
            .order_by(InventorySnapshotRow.revision.desc(), InventorySnapshotRow.captured_at.desc())
            .limit(1)
        )
        if row is None:
            return None
        raw_items = row.items_json if isinstance(row.items_json, list) else []
        items: list[InventoryItemInstance] = []
        for raw in raw_items:
            if not isinstance(raw, dict):
                continue
            base_id = int(raw.get("baseId") or 0)
            if base_id <= 0:
                continue
            items.append(
                InventoryItemInstance(
                    base_id=base_id,
                    quantity=int(raw.get("quantity") or 0),
                    plugin_name=raw.get("pluginName"),
                    editor_id=raw.get("editorId"),
                    instance_id=raw.get("instanceId"),
                    display_name=raw.get("displayName"),
                    worn=bool(raw.get("worn")),
                    worn_left=bool(raw.get("wornLeft")),
                    health=raw.get("health"),
                    enchantment_id=raw.get("enchantmentId"),
                    metadata=dict(raw.get("metadata") or {}),
                )
            )
        return InventorySnapshot(
            character_id=character_id,
            revision=int(row.revision),
            items=items,
            source=InventorySnapshotSource(row.source.value),
            profile_id=row.profile_id,
            actor_id=int(row.actor_id) if row.actor_id is not None else None,
            captured_at=row.captured_at,
            online=False,
            metadata=dict(row.metadata_json or {}),
        )

    async def _next_revision(self, character_id: UUID) -> int:
        latest = await self._db.scalar(
            select(InventorySnapshotRow.revision)
            .where(InventorySnapshotRow.character_id == character_id)
            .order_by(InventorySnapshotRow.revision.desc())
            .limit(1)
        )
        return int(latest or 0) + 1

    async def _persist_snapshot(self, snapshot: InventorySnapshot) -> None:
        items_json = [
            {
                "baseId": item.base_id,
                "quantity": item.quantity,
                "pluginName": item.plugin_name,
                "editorId": item.editor_id,
                "instanceId": item.instance_id,
                "displayName": item.display_name,
                "worn": item.worn,
                "wornLeft": item.worn_left,
                "health": item.health,
                "enchantmentId": item.enchantment_id,
                "metadata": item.metadata,
            }
            for item in snapshot.items
        ]
        row = InventorySnapshotRow(
            id=new_uuid7(),
            character_id=snapshot.character_id,
            revision=snapshot.revision,
            source=InventorySnapshotSourceDb(snapshot.source.value),
            profile_id=snapshot.profile_id,
            actor_id=snapshot.actor_id,
            items_json=items_json,
            metadata_json=snapshot.metadata,
            captured_at=snapshot.captured_at or utcnow(),
        )
        self._db.add(row)
        await self._db.flush()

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
                )
                if x is not None
            ).lower()
            if needle in hay:
                filtered.append(item)
        snapshot.items = filtered
        return snapshot
