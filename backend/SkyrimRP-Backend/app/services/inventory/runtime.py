"""InventoryRuntimeAdapter — única fronteira domínio → SkyMP (projeção)."""

from __future__ import annotations

import logging
from typing import Any
from uuid import UUID

from app.adapters.inventory.protocol import GameInventoryAdapter
from app.adapters.inventory.skymp import is_character_online
from app.domain.inventory.item_matching import NormalizedItemReference, local_form_id
from app.domain.inventory.types import GameInventoryEntry, GameInventorySnapshot, GameItemMutation, GameMutationResult
from app.models.inventory import CharacterInventoryEntry
from app.services.inventory import metrics as inv_metrics

logger = logging.getLogger(__name__)


class InventoryRuntimeAdapter:
    """Lê/escreve a projeção SkyMP. Nunca é fonte da verdade."""

    def __init__(self, adapter: GameInventoryAdapter, redis: Any | None = None) -> None:
        self._adapter = adapter
        self._redis = redis

    async def is_online(self, character_id: UUID) -> bool:
        if self._redis is None:
            return False
        return await is_character_online(self._redis, character_id)

    async def read_runtime_inventory(self, profile_id: int) -> GameInventorySnapshot:
        return await self._adapter.get_inventory(profile_id)

    async def apply_delta(
        self,
        profile_id: int,
        *,
        operation: str,
        ref: NormalizedItemReference,
        quantity: int,
        metadata: dict[str, Any] | None = None,
    ) -> GameMutationResult:
        mutation = GameItemMutation(
            base_id=ref.base_id,
            quantity=quantity,
            plugin_name=ref.plugin_name,
            editor_id=ref.editor_id,
            metadata=dict(metadata or {}),
        )
        if operation == "ADD":
            return await self._adapter.add_item(profile_id, mutation)
        return await self._adapter.remove_item(profile_id, mutation)

    async def replace_runtime_inventory(
        self,
        profile_id: int,
        entries: list[GameInventoryEntry],
        *,
        metadata: dict[str, Any] | None = None,
    ) -> GameMutationResult:
        replace = getattr(self._adapter, "replace_inventory", None)
        if callable(replace):
            return await replace(profile_id, entries, metadata or {})
        # Fallback: não há replace — reporta falha de projeção (DB já é autoridade).
        return GameMutationResult(
            success=False,
            error_code="UNSUPPORTED",
            error_message="Adapter não implementa replace_inventory",
            entries=entries,
        )

    async def apply_inventory_projection(
        self,
        profile_id: int,
        authoritative: list[CharacterInventoryEntry],
        *,
        metadata: dict[str, Any] | None = None,
    ) -> GameMutationResult:
        live: list[GameInventoryEntry] = []
        try:
            snap = await self.read_runtime_inventory(profile_id)
            live = list(snap.entries or [])
        except Exception as exc:  # noqa: BLE001
            logger.warning("inventory_runtime_read_failed profile=%s err=%s", profile_id, exc)

        worn_by_base: dict[int, GameInventoryEntry] = {}
        for entry in live:
            key = local_form_id(entry.base_id)
            if entry.worn or entry.worn_left:
                worn_by_base[key] = entry

        desired: list[GameInventoryEntry] = []
        for row in authoritative:
            if int(row.quantity) <= 0:
                continue
            key = local_form_id(int(row.base_id))
            worn = worn_by_base.get(key)
            desired.append(
                GameInventoryEntry(
                    base_id=int(row.base_id),
                    count=int(row.quantity),
                    worn=bool(worn.worn) if worn else False,
                    worn_left=bool(worn.worn_left) if worn else False,
                    health=worn.health if worn else None,
                    enchantment_id=worn.enchantment_id if worn else None,
                    name=worn.name if worn else None,
                    extra=dict(worn.extra) if worn else {},
                )
            )
        result = await self.replace_runtime_inventory(profile_id, desired, metadata=metadata)
        if result.success:
            logger.info(
                "inventory_runtime_synced profile=%s entries=%s",
                profile_id,
                len(desired),
            )
            inv_metrics.inc("inventory_runtime_synced_total")
        return result

    async def reconcile_runtime_inventory(
        self,
        profile_id: int,
        authoritative: list[CharacterInventoryEntry],
        *,
        metadata: dict[str, Any] | None = None,
    ) -> GameMutationResult:
        return await self.apply_inventory_projection(profile_id, authoritative, metadata=metadata)
