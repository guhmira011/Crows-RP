"""Cache Redis de progressão — nunca fonte de verdade."""

from __future__ import annotations

import json
import logging
from typing import Any
from uuid import UUID

logger = logging.getLogger(__name__)

CACHE_TTL_SECONDS = 300
SYNC_QUEUE_KEY = "progression:sync:queue"
SYNC_QUEUE_MAX = 500


def cache_key(character_id: UUID) -> str:
    return f"character:{character_id}:progression"


class ProgressionCache:
    def __init__(self, redis: Any, *, ttl_seconds: int = CACHE_TTL_SECONDS) -> None:
        self._redis = redis
        self._ttl = ttl_seconds

    async def get(self, character_id: UUID) -> dict[str, Any] | None:
        if self._redis is None:
            return None
        try:
            raw = await self._redis.get(cache_key(character_id))
        except Exception:  # noqa: BLE001
            logger.warning("progression cache get failed", exc_info=True)
            return None
        if not raw:
            return None
        try:
            text = raw.decode() if isinstance(raw, bytes) else raw
            data = json.loads(text)
            return data if isinstance(data, dict) else None
        except (TypeError, json.JSONDecodeError):
            return None

    async def set(self, character_id: UUID, payload: dict[str, Any]) -> None:
        if self._redis is None:
            return
        try:
            await self._redis.set(cache_key(character_id), json.dumps(payload, default=str), ex=self._ttl)
        except Exception:  # noqa: BLE001
            logger.warning("progression cache set failed", exc_info=True)

    async def invalidate(self, character_id: UUID) -> None:
        if self._redis is None:
            return
        try:
            await self._redis.delete(cache_key(character_id))
        except Exception:  # noqa: BLE001
            logger.warning("progression cache invalidate failed", exc_info=True)

    async def enqueue_sync(self, payload: dict[str, Any]) -> None:
        """Fila Backend → SkyMP (gamemode consome). Falha silenciosa se Redis offline."""
        if self._redis is None:
            return
        try:
            await self._redis.lpush(SYNC_QUEUE_KEY, json.dumps(payload, default=str))
            await self._redis.ltrim(SYNC_QUEUE_KEY, 0, SYNC_QUEUE_MAX - 1)
        except Exception:  # noqa: BLE001
            logger.warning("progression sync enqueue failed", exc_info=True)

    async def drain_sync_queue(self, *, limit: int = 50) -> list[dict[str, Any]]:
        if self._redis is None:
            return []
        items: list[dict[str, Any]] = []
        try:
            for _ in range(limit):
                raw = await self._redis.rpop(SYNC_QUEUE_KEY)
                if raw is None:
                    break
                text = raw.decode() if isinstance(raw, bytes) else raw
                data = json.loads(text)
                if isinstance(data, dict):
                    items.append(data)
        except Exception:  # noqa: BLE001
            logger.warning("progression sync drain failed", exc_info=True)
        return items
