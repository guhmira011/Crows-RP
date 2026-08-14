"""Estado server-side de loot de container (dungeon)."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ids import new_uuid7
from app.core.security_utils import utcnow
from app.domain.inventory.errors import (
    CONTAINER_NOT_FOUND,
    INSUFFICIENT_SOURCE_QUANTITY,
    STALE_GENERATION,
    InventoryError,
)
from app.domain.inventory.item_matching import NormalizedItemReference
from app.models.inventory import ContainerLootEntry, ContainerLootGenerationRow


def container_key(container_id: int | str) -> str:
    return str(container_id)


class ContainerLootStore:
    def __init__(self, db: AsyncSession) -> None:
        self._db = db

    async def current_generation(self, dungeon_id: str) -> ContainerLootGenerationRow | None:
        return await self._db.scalar(
            select(ContainerLootGenerationRow)
            .where(
                ContainerLootGenerationRow.dungeon_id == dungeon_id,
                ContainerLootGenerationRow.status == "ACTIVE",
            )
            .order_by(ContainerLootGenerationRow.generation.desc())
            .limit(1)
        )

    async def register_generation(
        self,
        *,
        dungeon_id: str,
        generation: int,
        loot_seed: int | None,
        containers: list[dict[str, Any]],
        metadata: dict[str, Any] | None = None,
    ) -> ContainerLootGenerationRow:
        existing_active = (
            await self._db.scalars(
                select(ContainerLootGenerationRow).where(
                    ContainerLootGenerationRow.dungeon_id == dungeon_id,
                    ContainerLootGenerationRow.status == "ACTIVE",
                )
            )
        ).all()
        now = utcnow()
        for row in existing_active:
            if int(row.generation) != int(generation):
                row.status = "SUPERSEDED"
                row.superseded_at = now

        gen = await self._db.scalar(
            select(ContainerLootGenerationRow).where(
                ContainerLootGenerationRow.dungeon_id == dungeon_id,
                ContainerLootGenerationRow.generation == int(generation),
            )
        )
        if gen is None:
            gen = ContainerLootGenerationRow(
                id=new_uuid7(),
                dungeon_id=dungeon_id,
                generation=int(generation),
                loot_seed=loot_seed,
                status="ACTIVE",
                metadata_json=metadata,
            )
            self._db.add(gen)
        else:
            gen.status = "ACTIVE"
            gen.loot_seed = loot_seed
            gen.superseded_at = None
            gen.metadata_json = metadata

        old_entries = (
            await self._db.scalars(
                select(ContainerLootEntry).where(
                    ContainerLootEntry.dungeon_id == dungeon_id,
                    ContainerLootEntry.generation == int(generation),
                )
            )
        ).all()
        for entry in old_entries:
            await self._db.delete(entry)

        for container in containers:
            cid = container_key(container["containerId"])
            for item in container.get("items") or []:
                ref: NormalizedItemReference = item["ref"]
                qty = int(item["quantity"])
                self._db.add(
                    ContainerLootEntry(
                        id=new_uuid7(),
                        dungeon_id=dungeon_id,
                        generation=int(generation),
                        container_id=cid,
                        loot_seed=loot_seed,
                        canonical_item_id=ref.canonical_id,
                        base_id=ref.base_id,
                        plugin_name=ref.plugin,
                        quantity=qty,
                        remaining_quantity=qty,
                        metadata_json=item.get("metadata"),
                    )
                )
        await self._db.flush()
        return gen

    async def take(
        self,
        *,
        dungeon_id: str,
        generation: int,
        container_id: int | str,
        ref: NormalizedItemReference,
        quantity: int,
    ) -> tuple[int, int]:
        active = await self.current_generation(dungeon_id)
        if active is None or int(active.generation) != int(generation):
            raise InventoryError(STALE_GENERATION, "Geração de loot expirada")

        cid = container_key(container_id)
        result = await self._db.execute(
            update(ContainerLootEntry)
            .where(
                ContainerLootEntry.dungeon_id == dungeon_id,
                ContainerLootEntry.generation == int(generation),
                ContainerLootEntry.container_id == cid,
                ContainerLootEntry.canonical_item_id == ref.canonical_id,
                ContainerLootEntry.remaining_quantity >= int(quantity),
            )
            .values(remaining_quantity=ContainerLootEntry.remaining_quantity - int(quantity))
        )
        if int(result.rowcount or 0) != 1:
            exists = await self._db.scalar(
                select(ContainerLootEntry).where(
                    ContainerLootEntry.dungeon_id == dungeon_id,
                    ContainerLootEntry.generation == int(generation),
                    ContainerLootEntry.container_id == cid,
                    ContainerLootEntry.canonical_item_id == ref.canonical_id,
                )
            )
            if exists is None:
                raise InventoryError(CONTAINER_NOT_FOUND, "Item não existe neste container")
            raise InventoryError(INSUFFICIENT_SOURCE_QUANTITY, "Quantidade insuficiente no container")

        row = await self._db.scalar(
            select(ContainerLootEntry).where(
                ContainerLootEntry.dungeon_id == dungeon_id,
                ContainerLootEntry.generation == int(generation),
                ContainerLootEntry.container_id == cid,
                ContainerLootEntry.canonical_item_id == ref.canonical_id,
            )
        )
        remaining = int(row.remaining_quantity) if row else 0
        return remaining + int(quantity), remaining

    async def list_container(
        self, dungeon_id: str, generation: int, container_id: int | str
    ) -> list[ContainerLootEntry]:
        cid = container_key(container_id)
        rows = (
            await self._db.scalars(
                select(ContainerLootEntry).where(
                    ContainerLootEntry.dungeon_id == dungeon_id,
                    ContainerLootEntry.generation == int(generation),
                    ContainerLootEntry.container_id == cid,
                    ContainerLootEntry.remaining_quantity > 0,
                )
            )
        ).all()
        return list(rows)
