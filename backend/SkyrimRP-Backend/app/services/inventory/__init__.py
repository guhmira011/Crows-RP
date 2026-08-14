"""Serviços do Inventory Service."""

from app.services.inventory.audit import InventoryAuditService
from app.services.inventory.catalog import ItemCatalogService, format_unknown_item_name
from app.services.inventory.entry_ops import add_item_to_entries, remove_item_from_entries
from app.services.inventory.lock import InventoryDistributedLock, InventoryLockError
from app.services.inventory.query import InventoryQueryService
from app.services.inventory.runtime import InventoryRuntimeAdapter
from app.services.inventory.store import AuthoritativeInventoryStore
from app.services.inventory.sync import InventorySyncService
from app.services.inventory.transactions import (
    InventoryOperationActor,
    InventoryTransactionResult,
    InventoryTransactionService,
    PendingCommandProcessingResult,
)

__all__ = [
    "InventoryAuditService",
    "InventoryDistributedLock",
    "InventoryLockError",
    "InventoryOperationActor",
    "AuthoritativeInventoryStore",
    "InventoryRuntimeAdapter",
    "InventorySyncService",
    "InventoryTransactionResult",
    "InventoryTransactionService",
    "ItemCatalogService",
    "PendingCommandProcessingResult",
    "add_item_to_entries",
    "format_unknown_item_name",
    "remove_item_from_entries",
]
