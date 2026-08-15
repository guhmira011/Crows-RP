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
        actor_character_id: UUID | None = None,
        actor_role_snapshot: dict[str, Any] | None = None,
        action_type: str,
        result: str,
        target_account_id: UUID | None = None,
        target_character_id: UUID | None = None,
        required_permission: str | None = None,
        reason: str | None = None,
        correlation_id: str | None = None,
        request_id: str | None = None,
        idempotency_key: str | None = None,
        server_id: str | None = None,
        game_session_id: str | None = None,
        success: bool | None = None,
        error_code: str | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> AdminAction:
        entry = AdminAction(
            id=new_uuid7(),
            actor_account_id=actor_account_id,
            actor_character_id=actor_character_id,
            actor_role_snapshot=actor_role_snapshot,
            target_account_id=target_account_id,
            target_character_id=target_character_id,
            action_type=action_type,
            request_id=request_id,
            idempotency_key=idempotency_key,
            server_id=server_id,
            game_session_id=game_session_id,
            required_permission=required_permission,
            reason=reason,
            result=result,
            success=(result.lower() in {"success", "allowed", "ok"}) if success is None else success,
            error_code=error_code,
            correlation_id=correlation_id,
            metadata_json=metadata,
            created_at=utcnow(),
        )
        self._db.add(entry)
        await self._db.flush()
        return entry
