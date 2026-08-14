"""SkyMpInventoryAdapter — ponte Redis/HTTP (leitura + mutação get/set).

add_base_item/remove_base_item são capacidades lógicas do adapter Crows
(implementadas via mp.get + mutate entries + mp.set + mp.get confirm),
NÃO APIs nativas dedicadas do ScampServer.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from typing import Any
from uuid import UUID

from app.core.ids import new_uuid7
from app.domain.inventory.capabilities import InventoryCapabilities
from app.domain.inventory.types import (
    GameInventoryEntry,
    GameInventorySnapshot,
    GameItemInstanceChanges,
    GameItemMutation,
    GameItemReference,
    GameMutationResult,
)

logger = logging.getLogger(__name__)

INVENTORY_QUERY_QUEUE_KEY = "inventory:query:queue"
INVENTORY_QUERY_RESULT_PREFIX = "inventory:query:result:"
INVENTORY_MUTATE_QUEUE_KEY = "inventory:mutate:queue"
INVENTORY_MUTATE_RESULT_PREFIX = "inventory:mutate:result:"
DEFAULT_QUERY_TIMEOUT_SECONDS = 8.0
DEFAULT_MUTATE_TIMEOUT_SECONDS = 12.0
DEFAULT_POLL_INTERVAL_SECONDS = 0.1


class UnsupportedInventoryOperation(Exception):
    def __init__(self, operation: str, message: str) -> None:
        self.operation = operation
        super().__init__(message)


class SkyMpInventoryAdapter:
    def __init__(
        self,
        redis: Any,
        *,
        query_timeout_seconds: float = DEFAULT_QUERY_TIMEOUT_SECONDS,
        mutate_timeout_seconds: float = DEFAULT_MUTATE_TIMEOUT_SECONDS,
        poll_interval_seconds: float = DEFAULT_POLL_INTERVAL_SECONDS,
    ) -> None:
        self._redis = redis
        self._query_timeout = query_timeout_seconds
        self._mutate_timeout = mutate_timeout_seconds
        self._poll_interval = poll_interval_seconds

    def get_capabilities(self) -> InventoryCapabilities:
        return InventoryCapabilities(
            can_list_inventory=True,
            can_get_item_count=True,
            can_add_item=True,
            can_remove_item=True,
            can_update_item_instance=False,
            can_detect_equipped=True,
            can_detect_item_events=False,
            can_query_offline=False,
            notes=(
                "Leitura: mp.get(actorId, 'inventory').",
                "Escrita: mp.set(actorId, 'inventory', { entries }) com get prévio e confirmação.",
                "add_base_item/remove_base_item = capacidades Crows, não APIs nativas ScampServer.",
            ),
        )

    async def get_inventory(self, player_id: int) -> GameInventorySnapshot:
        request_id = str(new_uuid7())
        payload = {
            "requestId": request_id,
            "profileId": int(player_id),
            "createdAtMs": int(time.time() * 1000),
        }
        await self._redis.rpush(INVENTORY_QUERY_QUEUE_KEY, json.dumps(payload))
        data = await self._await_result(
            f"{INVENTORY_QUERY_RESULT_PREFIX}{request_id}",
            self._query_timeout,
            label=f"inventory query profileId={player_id}",
        )
        return self._parse_snapshot(player_id, data)

    async def get_item_count(self, player_id: int, item: GameItemReference) -> int:
        snap = await self.get_inventory(player_id)
        return sum(e.count for e in snap.entries if e.base_id == item.base_id)

    async def add_item(self, player_id: int, item: GameItemMutation) -> GameMutationResult:
        return await self._mutate(player_id, item, operation="ADD_ITEM")

    async def remove_item(self, player_id: int, item: GameItemMutation) -> GameMutationResult:
        return await self._mutate(player_id, item, operation="REMOVE_ITEM")

    async def replace_inventory(
        self,
        player_id: int,
        entries: list[GameInventoryEntry],
        metadata: dict[str, Any] | None = None,
    ) -> GameMutationResult:
        command_id = str((metadata or {}).get("commandId") or new_uuid7())
        transaction_id = str((metadata or {}).get("transactionId") or "")
        correlation_id = str((metadata or {}).get("correlationId") or "")
        character_id = (metadata or {}).get("characterId")
        payload = {
            "commandId": command_id,
            "transactionId": transaction_id,
            "characterId": str(character_id) if character_id else None,
            "profileId": int(player_id),
            "operation": "REPLACE_INVENTORY",
            "item": {},
            "quantity": 0,
            "entries": [
                {
                    "baseId": e.base_id,
                    "count": e.count,
                    "worn": e.worn,
                    "wornLeft": e.worn_left,
                    "health": e.health,
                    "enchantmentId": e.enchantment_id,
                    "name": e.name,
                    **(e.extra or {}),
                }
                for e in entries
            ],
            "allowRemoveEquipped": False,
            "expected": {},
            "correlationId": correlation_id,
            "source": str((metadata or {}).get("source") or ""),
            "forceDirty": bool((metadata or {}).get("forceDirty", False)),
            "createdAtMs": int(time.time() * 1000),
        }
        await self._redis.rpush(INVENTORY_MUTATE_QUEUE_KEY, json.dumps(payload))
        try:
            data = await self._await_result(
                f"{INVENTORY_MUTATE_RESULT_PREFIX}{command_id}",
                self._mutate_timeout,
                label=f"inventory mutate REPLACE_INVENTORY profileId={player_id}",
            )
        except TimeoutError:
            return GameMutationResult(
                success=False,
                error_code="TIMEOUT",
                error_message="Timeout aguardando replace da projeção no gamemode",
            )
        return self._parse_mutation_result(data)

    async def _mutate(
        self,
        player_id: int,
        item: GameItemMutation,
        *,
        operation: str,
    ) -> GameMutationResult:
        command_id = str((item.metadata or {}).get("commandId") or new_uuid7())
        transaction_id = str((item.metadata or {}).get("transactionId") or "")
        correlation_id = str((item.metadata or {}).get("correlationId") or "")
        character_id = (item.metadata or {}).get("characterId")
        payload = {
            "commandId": command_id,
            "transactionId": transaction_id,
            "characterId": str(character_id) if character_id else None,
            "profileId": int(player_id),
            "operation": operation,
            "item": {
                "baseId": int(item.base_id),
                "pluginName": item.plugin_name,
                "editorId": item.editor_id,
            },
            "quantity": int(item.quantity),
            "allowRemoveEquipped": bool((item.metadata or {}).get("allowRemoveEquipped", False)),
            "expected": (item.metadata or {}).get("expected") or {},
            "correlationId": correlation_id,
            "createdAtMs": int(time.time() * 1000),
        }
        await self._redis.rpush(INVENTORY_MUTATE_QUEUE_KEY, json.dumps(payload))
        try:
            data = await self._await_result(
                f"{INVENTORY_MUTATE_RESULT_PREFIX}{command_id}",
                self._mutate_timeout,
                label=f"inventory mutate {operation} profileId={player_id}",
            )
        except TimeoutError:
            return GameMutationResult(
                success=False,
                error_code="TIMEOUT",
                error_message="Timeout aguardando resultado da mutação no gamemode",
            )
        return self._parse_mutation_result(data)

    async def update_item_instance(
        self,
        player_id: int,
        instance_id: str,
        changes: GameItemInstanceChanges,
    ) -> GameMutationResult:
        return GameMutationResult(
            success=False,
            error_code="UNSUPPORTED",
            error_message="update_item_instance não suportado pelo ScampServer JS",
        )

    async def _await_result(self, result_key: str, timeout: float, *, label: str) -> dict[str, Any]:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            raw = await self._redis.get(result_key)
            if raw is not None:
                await self._redis.delete(result_key)
                text = raw.decode() if isinstance(raw, bytes) else str(raw)
                return json.loads(text)
            await asyncio.sleep(self._poll_interval)
        raise TimeoutError(f"Timeout aguardando {label} (key={result_key})")

    def _parse_mutation_result(self, data: dict[str, Any]) -> GameMutationResult:
        status = str(data.get("status") or "")
        entries = self._parse_entries(data.get("inventory", {}).get("entries") if isinstance(data.get("inventory"), dict) else data.get("entries"))
        if status == "APPLIED":
            return GameMutationResult(
                success=True,
                previous_quantity=int(data["beforeQuantity"]) if data.get("beforeQuantity") is not None else None,
                current_quantity=int(data["afterQuantity"]) if data.get("afterQuantity") is not None else None,
                entries=entries,
            )
        return GameMutationResult(
            success=False,
            previous_quantity=int(data["beforeQuantity"]) if data.get("beforeQuantity") is not None else None,
            current_quantity=int(data["afterQuantity"]) if data.get("afterQuantity") is not None else None,
            error_code=str(data.get("errorCode") or status or "ENGINE_WRITE_FAILED"),
            error_message=str(data.get("errorMessage") or status),
            entries=entries,
        )

    def _parse_snapshot(self, player_id: int, data: dict[str, Any]) -> GameInventorySnapshot:
        if data.get("error") and not data.get("entries"):
            online = bool(data.get("online", False))
            if str(data.get("error")) in {"ACTOR_OFFLINE", "PLAYER_OFFLINE"}:
                return GameInventorySnapshot(player_id=player_id, entries=[], actor_id=None, online=False, raw=data)
            if not online:
                return GameInventorySnapshot(player_id=player_id, entries=[], actor_id=None, online=False, raw=data)
        entries = self._parse_entries(data.get("entries") or [])
        actor_raw = data.get("actorId")
        actor_id = int(actor_raw) if actor_raw is not None else None
        return GameInventorySnapshot(
            player_id=player_id,
            entries=entries,
            actor_id=actor_id,
            online=bool(data.get("online", True)),
            raw=data,
        )

    def _parse_entries(self, entries_raw: Any) -> list[GameInventoryEntry]:
        if not isinstance(entries_raw, list):
            return []
        entries: list[GameInventoryEntry] = []
        known = {"baseId", "count", "worn", "wornLeft", "health", "enchantmentId", "name"}
        for row in entries_raw:
            if not isinstance(row, dict):
                continue
            try:
                base_id = int(row.get("baseId") or 0)
                count = int(row.get("count") or 0)
            except (TypeError, ValueError):
                continue
            if base_id <= 0 or count <= 0:
                continue
            extra = {k: v for k, v in row.items() if k not in known}
            entries.append(
                GameInventoryEntry(
                    base_id=base_id,
                    count=count,
                    worn=bool(row.get("worn")),
                    worn_left=bool(row.get("wornLeft")),
                    health=float(row["health"]) if row.get("health") is not None else None,
                    enchantment_id=int(row["enchantmentId"]) if row.get("enchantmentId") is not None else None,
                    name=str(row["name"]) if row.get("name") else None,
                    extra=extra,
                )
            )
        return entries


async def is_character_online(redis: Any, character_id: UUID) -> bool:
    raw = await redis.get(f"presence:character:{character_id}")
    return raw is not None
