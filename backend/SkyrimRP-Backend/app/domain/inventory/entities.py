"""Entidades de domínio do inventário (independentes do SkyMP)."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any
from uuid import UUID

from app.domain.inventory.enums import (
    CreatedByType,
    InventoryCommandStatus,
    InventoryItemOperation,
    InventorySnapshotSource,
    InventoryTransactionStatus,
    InventoryTransactionType,
)


@dataclass(slots=True)
class InventoryItem:
    """Item de catálogo / referência lógica (ItemDefinition)."""

    base_id: int
    plugin_name: str | None = None
    editor_id: str | None = None
    display_name: str | None = None
    item_type: str | None = None
    weight: float | None = None
    base_value: int | None = None
    stackable: bool = True
    max_stack: int | None = None
    tradable: bool = True
    sellable: bool = True
    droppable: bool = True
    buyable: bool = True
    quest_item: bool = False
    admin_only: bool = False
    enabled: bool = True
    allowed_sources: list[str] | None = None
    metadata: dict[str, Any] = field(default_factory=dict)

    @property
    def canonical_id(self) -> str:
        from app.domain.inventory.item_matching import canonical_item_id

        return canonical_item_id(self.plugin_name, self.base_id)

    @property
    def is_unknown(self) -> bool:
        if bool((self.metadata or {}).get("unknown")):
            return True
        return self.display_name is None or self.display_name.startswith("Unknown Item")


@dataclass(slots=True)
class InventoryItemInstance:
    """Instância (ou stack) presente no inventário de um personagem."""

    base_id: int
    quantity: int
    plugin_name: str | None = None
    editor_id: str | None = None
    instance_id: str | None = None
    display_name: str | None = None
    worn: bool = False
    worn_left: bool = False
    health: float | None = None
    enchantment_id: int | None = None
    reserved_quantity: int = 0
    metadata: dict[str, Any] = field(default_factory=dict)

    @property
    def available_quantity(self) -> int:
        return max(0, int(self.quantity) - int(self.reserved_quantity))

    @property
    def is_equipped(self) -> bool:
        return self.worn or self.worn_left


@dataclass(slots=True)
class InventorySnapshot:
    character_id: UUID
    revision: int
    items: list[InventoryItemInstance]
    source: InventorySnapshotSource
    profile_id: int | None = None
    actor_id: int | None = None
    captured_at: datetime | None = None
    online: bool = False
    metadata: dict[str, Any] = field(default_factory=dict)

    def total_quantity_for(self, base_id: int) -> int:
        return sum(i.quantity for i in self.items if i.base_id == base_id)


@dataclass(slots=True)
class InventoryTransactionItem:
    base_id: int
    quantity: int
    operation: InventoryItemOperation
    plugin_name: str | None = None
    editor_id: str | None = None
    instance_id: str | None = None
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass(slots=True)
class InventoryTransaction:
    id: UUID
    transaction_type: InventoryTransactionType
    status: InventoryTransactionStatus
    source_character_id: UUID | None
    target_character_id: UUID | None
    created_by_type: CreatedByType
    created_by_id: str | None
    idempotency_key: str
    correlation_id: str
    reason: str | None = None
    metadata: dict[str, Any] = field(default_factory=dict)
    error_code: str | None = None
    error_message: str | None = None
    items: list[InventoryTransactionItem] = field(default_factory=list)
    created_at: datetime | None = None
    updated_at: datetime | None = None
    applied_at: datetime | None = None


@dataclass(slots=True)
class InventoryCommand:
    id: UUID
    character_id: UUID
    transaction_id: UUID | None
    status: InventoryCommandStatus
    payload: dict[str, Any]
    attempts: int = 0
    max_attempts: int = 10
    last_error: str | None = None
    created_at: datetime | None = None
    applied_at: datetime | None = None


@dataclass(slots=True)
class InventoryReservation:
    id: UUID
    character_id: UUID
    transaction_id: UUID
    base_id: int
    quantity: int
    instance_id: str | None = None
    metadata: dict[str, Any] = field(default_factory=dict)
    expires_at: datetime | None = None
