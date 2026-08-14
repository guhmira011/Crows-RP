"""Protocolo GameInventoryAdapter — única porta para APIs do SkyMP."""

from __future__ import annotations

from typing import Any, Protocol, runtime_checkable

from app.domain.inventory.capabilities import InventoryCapabilities
from app.domain.inventory.types import (
    GameInventoryEntry,
    GameInventorySnapshot,
    GameItemInstanceChanges,
    GameItemMutation,
    GameItemReference,
    GameMutationResult,
)


@runtime_checkable
class GameInventoryAdapter(Protocol):
    def get_capabilities(self) -> InventoryCapabilities: ...

    async def get_inventory(self, player_id: int) -> GameInventorySnapshot: ...

    async def get_item_count(self, player_id: int, item: GameItemReference) -> int: ...

    async def add_item(self, player_id: int, item: GameItemMutation) -> GameMutationResult: ...

    async def remove_item(self, player_id: int, item: GameItemMutation) -> GameMutationResult: ...

    async def replace_inventory(
        self,
        player_id: int,
        entries: list[GameInventoryEntry],
        metadata: dict[str, Any] | None = None,
    ) -> GameMutationResult: ...

    async def update_item_instance(
        self,
        player_id: int,
        instance_id: str,
        changes: GameItemInstanceChanges,
    ) -> GameMutationResult: ...
