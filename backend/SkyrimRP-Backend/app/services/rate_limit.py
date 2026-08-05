from __future__ import annotations

from redis.asyncio import Redis

from app.core.config import Settings
from app.core.errors import AppError, RATE_LIMITED


class RateLimitService:
    def __init__(self, redis: Redis, settings: Settings) -> None:
        self._redis = redis
        self._settings = settings

    async def check(self, key: str, limit: int, window_seconds: int = 60) -> None:
        full = f"ratelimit:{key}"
        count = await self._redis.incr(full)
        if count == 1:
            await self._redis.expire(full, window_seconds)
        if count > limit:
            raise AppError(RATE_LIMITED, "Muitas tentativas. Tente novamente em breve.", status_code=429)
