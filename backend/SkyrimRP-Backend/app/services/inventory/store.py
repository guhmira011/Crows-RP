"""Mutações atômicas do inventário autoritativo (PostgreSQL)."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ids import new_uuid7
from app.domain.inventory.errors import (
    INSUFFICIENT_AVAILABLE_QUANTITY,
    INSUFFICIENT_QUANTITY,
    InventoryError,
)
from app.domain.inventory.item_matching import NormalizedItemReference
from app.models.inventory import CharacterInventoryEntry


class AuthoritativeInventoryStore:
    def __init__(self, db: AsyncSession) -> None:
        self._db = db

    async def list_entries(self, character_id: UUID) -> list[CharacterInventoryEntry]:
        rows = (
            await self._db.scalars(
                select(CharacterInventoryEntry)
                .where(CharacterInventoryEntry.character_id == character_id)
                .order_by(CharacterInventoryEntry.canonical_item_id.asc())
            )
        ).all()
        return list(rows)

    async def get_entry(
        self,
        character_id: UUID,
        ref: NormalizedItemReference,
        *,
        for_update: bool = False,
    ) -> CharacterInventoryEntry | None:
        stmt = select(CharacterInventoryEntry).where(
            CharacterInventoryEntry.character_id == character_id,
            CharacterInventoryEntry.canonical_item_id == ref.canonical_id,
        )
        if for_update:
            stmt = stmt.with_for_update()
        return await self._db.scalar(stmt.limit(1))

    async def available_quantity(self, character_id: UUID, ref: NormalizedItemReference) -> int:
        row = await self.get_entry(character_id, ref, for_update=True)
        if row is None:
            return 0
        return max(0, int(row.quantity) - int(row.reserved_quantity or 0))

    async def add(
        self,
        character_id: UUID,
        ref: NormalizedItemReference,
        quantity: int,
    ) -> tuple[int, int]:
        row = await self.get_entry(character_id, ref, for_update=True)
        if row is None:
            row = CharacterInventoryEntry(
                id=new_uuid7(),
                character_id=character_id,
                canonical_item_id=ref.canonical_id,
                base_id=ref.base_id,
                plugin_name=ref.plugin,
                editor_id=ref.editor_id,
                quantity=int(quantity),
                reserved_quantity=0,
            )
            self._db.add(row)
            await self._db.flush()
            return 0, int(quantity)
        previous = int(row.quantity)
        row.quantity = previous + int(quantity)
        await self._db.flush()
        return previous, int(row.quantity)

    async def remove(
        self,
        character_id: UUID,
        ref: NormalizedItemReference,
        quantity: int,
    ) -> tuple[int, int]:
        row = await self.get_entry(character_id, ref, for_update=True)
        if row is None:
            raise InventoryError(INSUFFICIENT_QUANTITY, "Personagem não possui o item")
        reserved = int(row.reserved_quantity or 0)
        available = int(row.quantity) - reserved
        if available < int(quantity):
            code = INSUFFICIENT_AVAILABLE_QUANTITY if reserved > 0 else INSUFFICIENT_QUANTITY
            raise InventoryError(code, "Quantidade disponível insuficiente")
        previous = int(row.quantity)
        row.quantity = previous - int(quantity)
        if row.quantity <= 0 and reserved <= 0:
            await self._db.delete(row)
            await self._db.flush()
            return previous, 0
        await self._db.flush()
        return previous, int(row.quantity)

    async def reserve(
        self,
        character_id: UUID,
        ref: NormalizedItemReference,
        quantity: int,
    ) -> tuple[int, int]:
        row = await self.get_entry(character_id, ref, for_update=True)
        if row is None:
            raise InventoryError(INSUFFICIENT_QUANTITY, "Personagem não possui o item")
        reserved = int(row.reserved_quantity or 0)
        available = int(row.quantity) - reserved
        if available < int(quantity):
            raise InventoryError(INSUFFICIENT_AVAILABLE_QUANTITY, "Quantidade disponível insuficiente para reserva")
        row.reserved_quantity = reserved + int(quantity)
        if row.reserved_quantity < 0 or row.reserved_quantity > int(row.quantity):
            raise InventoryError(INSUFFICIENT_AVAILABLE_QUANTITY, "Invariante de reserva violada")
        await self._db.flush()
        return available, available - int(quantity)

    async def release(
        self,
        character_id: UUID,
        ref: NormalizedItemReference,
        quantity: int,
    ) -> int:
        row = await self.get_entry(character_id, ref, for_update=True)
        if row is None:
            return 0
        reserved = int(row.reserved_quantity or 0)
        release_qty = min(int(quantity), reserved)
        row.reserved_quantity = reserved - release_qty
        if row.reserved_quantity < 0:
            row.reserved_quantity = 0
        if int(row.quantity) <= 0 and int(row.reserved_quantity or 0) <= 0:
            await self._db.delete(row)
            await self._db.flush()
            return 0
        await self._db.flush()
        return int(row.reserved_quantity)

    async def consume_reserved(
        self,
        character_id: UUID,
        ref: NormalizedItemReference,
        quantity: int,
    ) -> tuple[int, int]:
        """Consome quantidade já reservada (settlement). Decrementa quantity e reserved."""
        row = await self.get_entry(character_id, ref, for_update=True)
        if row is None:
            raise InventoryError(INSUFFICIENT_QUANTITY, "Personagem não possui o item reservado")
        reserved = int(row.reserved_quantity or 0)
        total = int(row.quantity)
        if reserved < int(quantity) or total < int(quantity):
            raise InventoryError(INSUFFICIENT_AVAILABLE_QUANTITY, "Reserva insuficiente para settlement")
        previous = total
        row.quantity = total - int(quantity)
        row.reserved_quantity = reserved - int(quantity)
        if row.reserved_quantity < 0 or row.quantity < 0 or row.reserved_quantity > row.quantity:
            raise InventoryError(INSUFFICIENT_AVAILABLE_QUANTITY, "Invariante de reserva violada no settlement")
        if row.quantity <= 0 and row.reserved_quantity <= 0:
            await self._db.delete(row)
            await self._db.flush()
            return previous, 0
        await self._db.flush()
        return previous, int(row.quantity)

    async def set_quantity(
        self,
        character_id: UUID,
        ref: NormalizedItemReference,
        quantity: int,
    ) -> tuple[int, int]:
        if quantity < 0:
            raise InventoryError(INSUFFICIENT_QUANTITY, "Quantidade negativa")
        row = await self.get_entry(character_id, ref, for_update=True)
        previous = int(row.quantity) if row else 0
        if quantity == 0:
            if row is not None and int(row.reserved_quantity or 0) <= 0:
                await self._db.delete(row)
                await self._db.flush()
            elif row is not None:
                row.quantity = 0
                await self._db.flush()
            return previous, 0
        if row is None:
            await self.add(character_id, ref, quantity)
            return 0, quantity
        row.quantity = quantity
        await self._db.flush()
        return previous, quantity
