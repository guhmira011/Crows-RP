from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ids import new_uuid7
from app.core.security_utils import utcnow
from app.models import AdminAction


class AdminAuditService:
    def __init__(self, db: AsyncSession) -> None:
        self._db = db

    async def log(
        self,
        *,
        actor_account_id: UUID,
        action_type: str,
        result: str,
        target_account_id: UUID | None = None,
        target_character_id: UUID | None = None,
        required_permission: str | None = None,
        reason: str | None = None,
        correlation_id: str | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> AdminAction:
        entry = AdminAction(
            id=new_uuid7(),
            actor_account_id=actor_account_id,
            target_account_id=target_account_id,
            target_character_id=target_character_id,
            action_type=action_type,
            required_permission=required_permission,
            reason=reason,
            result=result,
            correlation_id=correlation_id,
            metadata_json=metadata,
            created_at=utcnow(),
        )
        self._db.add(entry)
        await self._db.flush()
        return entry
