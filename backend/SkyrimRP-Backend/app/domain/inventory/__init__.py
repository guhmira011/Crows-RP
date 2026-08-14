"""Domínio de inventário Crows RP."""

from app.domain.inventory.capabilities import InventoryCapabilities
from app.domain.inventory.entities import (
    InventoryCommand,
    InventoryItem,
    InventoryItemInstance,
    InventoryReservation,
    InventorySnapshot,
    InventoryTransaction,
    InventoryTransactionItem,
)
from app.domain.inventory.enums import (
    CreatedByType,
    InventoryCommandStatus,
    InventoryDivergenceKind,
    InventoryItemOperation,
    InventorySnapshotSource,
    InventoryTransactionStatus,
    InventoryTransactionType,
)
from app.domain.inventory.item_matching import (
    canonical_item_id,
    normalize_item_id,
    normalize_item_reference,
)
from app.domain.inventory.record_types import INVENTORY_RECORD_TYPES, REQUIRED_BASE_ITEMS
from app.domain.inventory.types import (
    GameInventoryEntry,
    GameInventorySnapshot,
    GameItemInstanceChanges,
    GameItemMutation,
    GameItemReference,
    GameMutationResult,
)

__all__ = [
    "CreatedByType",
    "GameInventoryEntry",
    "GameInventorySnapshot",
    "GameItemInstanceChanges",
    "GameItemMutation",
    "GameItemReference",
    "GameMutationResult",
    "INVENTORY_RECORD_TYPES",
    "InventoryCapabilities",
    "InventoryCommand",
    "InventoryCommandStatus",
    "InventoryDivergenceKind",
    "InventoryItem",
    "InventoryItemInstance",
    "InventoryItemOperation",
    "InventoryReservation",
    "InventorySnapshot",
    "InventorySnapshotSource",
    "InventoryTransaction",
    "InventoryTransactionItem",
    "InventoryTransactionStatus",
    "REQUIRED_BASE_ITEMS",
    "canonical_item_id",
    "normalize_item_id",
    "normalize_item_reference",
]
