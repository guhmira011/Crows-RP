"""Auditoria imutável de inventário."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ids import new_uuid7
from app.models.inventory import InventoryAuditLogRow


class InventoryAuditService:
    def __init__(self, db: AsyncSession) -> None:
        self._db = db

    async def log(
        self,
        *,
        action: str,
        character_id: UUID | None = None,
        transaction_id: UUID | None = None,
        command_id: UUID | None = None,
        correlation_id: str | None = None,
        actor_account_id: UUID | None = None,
        profile_id: int | None = None,
        actor_id: int | None = None,
        operation: str | None = None,
        created_by_type: str | None = None,
        created_by_id: str | None = None,
        base_id: int | None = None,
        requested_quantity: int | None = None,
        previous_quantity: int | None = None,
        current_quantity: int | None = None,
        status: str | None = None,
        reason: str | None = None,
        ip_hash: str | None = None,
        error_code: str | None = None,
        error_message: str | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> None:
        # Nunca persistir tokens/JWT/senhas
        safe_meta = dict(metadata or {})
        for banned in ("token", "jwt", "password", "redisToken", "lockToken", "authorization"):
            safe_meta.pop(banned, None)
        self._db.add(
            InventoryAuditLogRow(
                id=new_uuid7(),
                character_id=character_id,
                transaction_id=transaction_id,
                command_id=command_id,
                correlation_id=correlation_id,
                actor_account_id=actor_account_id,
                profile_id=profile_id,
                actor_id=actor_id,
                action=action,
                operation=operation,
                created_by_type=created_by_type,
                created_by_id=created_by_id,
                ip_hash=ip_hash,
                base_id=base_id,
                requested_quantity=requested_quantity,
                previous_quantity=previous_quantity,
                current_quantity=current_quantity,
                status=status,
                reason=reason,
                error_code=error_code,
                error_message=error_message,
                metadata_json=safe_meta or None,
            )
        )
