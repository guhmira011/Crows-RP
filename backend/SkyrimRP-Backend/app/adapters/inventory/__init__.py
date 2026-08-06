"""Adapters de inventário do jogo."""

from app.adapters.inventory.fake import FakeGameInventoryAdapter
from app.adapters.inventory.protocol import GameInventoryAdapter
from app.adapters.inventory.skymp import (
    INVENTORY_MUTATE_QUEUE_KEY,
    INVENTORY_MUTATE_RESULT_PREFIX,
    INVENTORY_QUERY_QUEUE_KEY,
    INVENTORY_QUERY_RESULT_PREFIX,
    SkyMpInventoryAdapter,
    UnsupportedInventoryOperation,
    is_character_online,
)

__all__ = [
    "FakeGameInventoryAdapter",
    "GameInventoryAdapter",
    "INVENTORY_MUTATE_QUEUE_KEY",
    "INVENTORY_MUTATE_RESULT_PREFIX",
    "INVENTORY_QUERY_QUEUE_KEY",
    "INVENTORY_QUERY_RESULT_PREFIX",
    "SkyMpInventoryAdapter",
    "UnsupportedInventoryOperation",
    "is_character_online",
]
