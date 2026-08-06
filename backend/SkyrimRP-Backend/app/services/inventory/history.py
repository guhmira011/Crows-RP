"""Serviço de histórico e timeline de auditoria de inventário."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import Select, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Account
from app.models.inventory import InventoryAuditLogRow, InventoryTransactionItemRow, InventoryTransactionRow
from app.services.inventory.catalog import ItemCatalogService


class InventoryHistoryService:
    def __init__(self, db: AsyncSession, catalog: ItemCatalogService | None = None) -> None:
        self._db = db
        self._catalog = catalog or ItemCatalogService(db)

    async def list_history(
        self,
        character_id: UUID,
        *,
        operation: str | None = None,
        status: str | None = None,
        created_by: str | None = None,
        date_from: datetime | None = None,
        date_to: datetime | None = None,
        item_base_id: int | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[dict[str, Any]], int]:
        stmt: Select[Any] = select(InventoryTransactionRow).where(
            (InventoryTransactionRow.source_character_id == character_id)
            | (InventoryTransactionRow.target_character_id == character_id)
        )
        if operation:
            stmt = stmt.where(InventoryTransactionRow.transaction_type == operation)
        if status:
            stmt = stmt.where(InventoryTransactionRow.status == status)
        if created_by:
            stmt = stmt.where(InventoryTransactionRow.created_by_id == created_by)
        if date_from:
            stmt = stmt.where(InventoryTransactionRow.created_at >= date_from)
        if date_to:
            stmt = stmt.where(InventoryTransactionRow.created_at <= date_to)
        if item_base_id is not None:
            stmt = stmt.where(
                InventoryTransactionRow.id.in_(
                    select(InventoryTransactionItemRow.transaction_id).where(
                        InventoryTransactionItemRow.base_id == int(item_base_id)
                    )
                )
            )

        total = int(await self._db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
        rows = (
            await self._db.scalars(
                stmt.order_by(InventoryTransactionRow.created_at.desc()).offset(offset).limit(limit)
            )
        ).all()

        items: list[dict[str, Any]] = []
        for tx in rows:
            item_row = await self._db.scalar(
                select(InventoryTransactionItemRow)
                .where(InventoryTransactionItemRow.transaction_id == tx.id)
                .limit(1)
            )
            base_id = int(item_row.base_id) if item_row else (tx.metadata_json or {}).get("item", {}).get("baseId")
            display = None
            if base_id:
                cat = await self._catalog.resolve(int(base_id))
                display = cat.display_name
            created_by_name = None
            if tx.created_by_type == "ADMIN" and tx.created_by_id:
                try:
                    acc = await self._db.get(Account, UUID(tx.created_by_id))
                    created_by_name = acc.username if acc else None
                except ValueError:
                    created_by_name = None

            audit = await self._db.scalar(
                select(InventoryAuditLogRow)
                .where(
                    InventoryAuditLogRow.transaction_id == tx.id,
                    InventoryAuditLogRow.action.in_(
                        ["inventory.transaction.applied", "inventory.transaction.failed"]
                    ),
                )
                .order_by(InventoryAuditLogRow.created_at.desc())
                .limit(1)
            )
            items.append(
                {
                    "transactionId": tx.id,
                    "operation": tx.transaction_type.value,
                    "status": tx.status.value,
                    "item": {
                        "baseId": base_id,
                        "displayName": display or (f"Unknown Item — baseId 0x{int(base_id):08X}" if base_id else None),
                    },
                    "requestedQuantity": int(item_row.quantity) if item_row else (tx.metadata_json or {}).get("quantity"),
                    "beforeQuantity": audit.previous_quantity if audit else None,
                    "afterQuantity": audit.current_quantity if audit else None,
                    "reason": tx.reason,
                    "createdBy": {
                        "type": tx.created_by_type,
                        "id": tx.created_by_id,
                        "displayName": created_by_name or tx.created_by_id,
                    },
                    "createdAt": tx.created_at,
                    "appliedAt": tx.applied_at,
                    "correlationId": tx.correlation_id,
                    "errorCode": tx.error_code,
                    "errorMessage": tx.error_message,
                }
            )
        return items, total

    async def audit_timeline(self, transaction_id: UUID) -> list[dict[str, Any]]:
        rows = (
            await self._db.scalars(
                select(InventoryAuditLogRow)
                .where(InventoryAuditLogRow.transaction_id == transaction_id)
                .order_by(InventoryAuditLogRow.created_at.asc())
            )
        ).all()
        action_map = {
            "inventory.transaction.created": "REQUEST_CREATED",
            "inventory.command.pending": "COMMAND_QUEUED",
            "inventory.transaction.applying": "ENGINE_WRITE_REQUESTED",
            "inventory.transaction.applied": "TRANSACTION_APPLIED",
            "inventory.transaction.failed": "TRANSACTION_FAILED",
            "inventory.transaction.requires_reconciliation": "WRITE_RESULT_UNKNOWN",
            "inventory.command.cancelled": "COMMAND_CANCELLED",
            "inventory.reconciliation.opened": "RECONCILIATION_OPENED",
            "inventory.reconciliation.resolved": "RECONCILIATION_RESOLVED",
        }
        out: list[dict[str, Any]] = []
        for row in rows:
            meta = dict(row.metadata_json or {})
            for banned in ("token", "jwt", "password", "redisToken", "lockToken", "authorization"):
                meta.pop(banned, None)
            out.append(
                {
                    "event": action_map.get(row.action, row.action),
                    "action": row.action,
                    "status": row.status,
                    "at": row.created_at,
                    "previousQuantity": row.previous_quantity,
                    "currentQuantity": row.current_quantity,
                    "errorCode": row.error_code,
                    "errorMessage": row.error_message,
                    "metadata": meta,
                }
            )
        return out
