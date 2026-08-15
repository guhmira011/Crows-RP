from __future__ import annotations

import json
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from typing import Any, AsyncIterator
from uuid import uuid4

from app.schemas.admin_protocol import ADMIN_PROTOCOL_VERSION


@dataclass(frozen=True)
class AdminRealtimeEvent:
    version: int
    eventId: str
    serverId: str
    sequence: int
    eventType: str
    createdAt: str
    payload: dict[str, Any]


class AdminRealtimePublisher:
    def __init__(self, redis) -> None:
        self._redis = redis

    @staticmethod
    def channel(server_id: str) -> str:
        return f"crows:admin:{server_id}"

    @staticmethod
    def sequence_key(server_id: str) -> str:
        return f"crows:admin:{server_id}:sequence"

    async def publish(
        self,
        *,
        server_id: str,
        event_type: str,
        payload: dict[str, Any],
    ) -> AdminRealtimeEvent:
        sequence = int(await self._redis.incr(self.sequence_key(server_id)))
        event = AdminRealtimeEvent(
            version=ADMIN_PROTOCOL_VERSION,
            eventId=str(uuid4()),
            serverId=server_id,
            sequence=sequence,
            eventType=event_type,
            createdAt=datetime.now(timezone.utc).isoformat(),
            payload=payload,
        )
        await self._redis.publish(self.channel(server_id), json.dumps(asdict(event), separators=(",", ":")))
        return event

    async def current_sequence(self, server_id: str) -> int:
        value = await self._redis.get(self.sequence_key(server_id))
        return int(value or 0)


class AdminRealtimeSubscriber:
    def __init__(self, redis, server_id: str) -> None:
        self._redis = redis
        self._server_id = server_id

    async def events(self) -> AsyncIterator[AdminRealtimeEvent]:
        pubsub = self._redis.pubsub()
        await pubsub.subscribe(AdminRealtimePublisher.channel(self._server_id))
        try:
            async for message in pubsub.listen():
                if message.get("type") != "message":
                    continue
                raw = message.get("data")
                if isinstance(raw, bytes):
                    raw = raw.decode("utf-8")
                data = json.loads(str(raw))
                yield AdminRealtimeEvent(**data)
        finally:
            await pubsub.unsubscribe(AdminRealtimePublisher.channel(self._server_id))
            await pubsub.aclose()
