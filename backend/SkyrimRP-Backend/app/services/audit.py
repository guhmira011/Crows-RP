from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ids import new_uuid7
from app.core.security_utils import utcnow
from app.models import AuditLog


class AuditService:
    def __init__(self, db: AsyncSession) -> None:
        self._db = db

    async def log(
        self,
        *,
        event_type: str,
        result: str,
        account_id: UUID | None = None,
        character_id: UUID | None = None,
        session_id: UUID | None = None,
        ip_hash: str | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> None:
        entry = AuditLog(
            id=new_uuid7(),
            account_id=account_id,
            character_id=character_id,
            session_id=session_id,
            event_type=event_type,
            result=result,
            ip_hash=ip_hash,
            metadata_json=metadata,
            created_at=utcnow(),
        )
        self._db.add(entry)
        await self._db.flush()
