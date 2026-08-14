"""Lock distribuído Redis para inventário: inventory:lock:{characterId}."""

from __future__ import annotations

import asyncio
import logging
import random
import secrets
from dataclasses import dataclass
from typing import Any
from uuid import UUID

logger = logging.getLogger(__name__)

# Liberação atômica somente se o token coincidir
_RELEASE_LUA = """
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('del', KEYS[1])
end
return 0
"""

_RENEW_LUA = """
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('pexpire', KEYS[1], ARGV[2])
end
return 0
"""


@dataclass(slots=True)
class InventoryLockHandle:
    character_id: UUID
    key: str
    token: str
    ttl_seconds: float


class InventoryLockError(Exception):
    def __init__(self, code: str, message: str) -> None:
        self.code = code
        super().__init__(message)


class InventoryDistributedLock:
    """
    Lock com token aleatório, TTL, renovação e release seguro.

    Para operações com dois personagens no futuro: adquirir locks em ordem
    lexicográfica de characterId (str) para evitar deadlock.
    """

    def __init__(
        self,
        redis: Any,
        *,
        ttl_seconds: float = 15.0,
        acquire_timeout_seconds: float = 5.0,
        retry_min_ms: int = 100,
        retry_max_ms: int = 250,
    ) -> None:
        self._redis = redis
        self._ttl = ttl_seconds
        self._acquire_timeout = acquire_timeout_seconds
        self._retry_min_ms = retry_min_ms
        self._retry_max_ms = retry_max_ms

    def _key(self, character_id: UUID) -> str:
        return f"inventory:lock:{character_id}"

    async def acquire(self, character_id: UUID) -> InventoryLockHandle:
        key = self._key(character_id)
        token = secrets.token_urlsafe(24)
        deadline = asyncio.get_event_loop().time() + self._acquire_timeout
        ttl_ms = int(self._ttl * 1000)
        while True:
            ok = await self._redis.set(key, token, nx=True, px=ttl_ms)
            if ok:
                return InventoryLockHandle(
                    character_id=character_id,
                    key=key,
                    token=token,
                    ttl_seconds=self._ttl,
                )
            if asyncio.get_event_loop().time() >= deadline:
                raise InventoryLockError(
                    "LOCK_CONFLICT",
                    f"Não foi possível adquirir inventory:lock:{character_id}",
                )
            delay = random.randint(self._retry_min_ms, self._retry_max_ms) / 1000.0
            await asyncio.sleep(delay)

    async def acquire_many(self, character_ids: list[UUID]) -> list[InventoryLockHandle]:
        """Adquire locks em ordem lexicográfica de characterId (preparação para trade)."""
        ordered = sorted({cid for cid in character_ids}, key=lambda x: str(x))
        handles: list[InventoryLockHandle] = []
        try:
            for cid in ordered:
                handles.append(await self.acquire(cid))
            return handles
        except Exception:
            for handle in reversed(handles):
                await self.release(handle)
            raise

    async def renew(self, handle: InventoryLockHandle) -> bool:
        ttl_ms = int(handle.ttl_seconds * 1000)
        try:
            result = await self._redis.eval(_RENEW_LUA, 1, handle.key, handle.token, str(ttl_ms))
            return int(result or 0) == 1
        except Exception:  # noqa: BLE001
            # fakeredis pode não ter eval — fallback get+pexpire se token bate
            current = await self._redis.get(handle.key)
            text = current.decode() if isinstance(current, bytes) else current
            if text == handle.token:
                await self._redis.pexpire(handle.key, ttl_ms)
                return True
            return False

    async def release(self, handle: InventoryLockHandle) -> None:
        try:
            await self._redis.eval(_RELEASE_LUA, 1, handle.key, handle.token)
            return
        except Exception:  # noqa: BLE001
            current = await self._redis.get(handle.key)
            text = current.decode() if isinstance(current, bytes) else current
            if text == handle.token:
                await self._redis.delete(handle.key)
            # Nunca DEL cego se token não bate
