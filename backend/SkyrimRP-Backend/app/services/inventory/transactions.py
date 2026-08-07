"""InventoryTransactionService — única porta de mutação de inventário."""

from __future__ import annotations

import hashlib
import json
import logging
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.inventory.protocol import GameInventoryAdapter
from app.adapters.inventory.skymp import is_character_online
from app.core.ids import new_uuid7
from app.core.security_utils import utcnow
from app.domain.inventory.enums import (
    CreatedByType,
    InventoryCommandStatus,
    InventoryItemOperation,
    InventorySnapshotSource,
    InventoryTransactionStatus,
    InventoryTransactionType,
)
from app.domain.inventory.item_matching import NormalizedItemReference, normalize_item_reference
from app.domain.inventory.types import GameItemMutation
from app.models import Character, EngineProfile
from app.models.inventory import (
    InventoryCommandRow,
    InventoryCommandStatusDb,
    InventorySnapshotRow,
    InventorySnapshotSourceDb,
    InventoryTransactionItemRow,
    InventoryTransactionRow,
    InventoryTransactionStatusDb,
    InventoryTransactionTypeDb,
)
from app.services.inventory.audit import InventoryAuditService
from app.services.inventory.catalog import ItemCatalogService
from app.services.inventory.lock import InventoryDistributedLock, InventoryLockError

logger = logging.getLogger(__name__)

MAX_QUANTITY = 100_000
DEFAULT_COMMAND_MAX_ATTEMPTS = 5


@dataclass(slots=True)
class InventoryOperationActor:
    created_by_type: CreatedByType
    created_by_id: str
    account_id: UUID | None = None
    ip_hash: str | None = None
    can_grant_admin_only: bool = False


@dataclass(slots=True)
class InventoryTransactionResult:
    transaction_id: UUID
    status: str
    character_online: bool
    previous_revision: int | None = None
    current_revision: int | None = None
    command_id: UUID | None = None
    command_status: str | None = None
    previous_quantity: int | None = None
    current_quantity: int | None = None
    base_id: int | None = None
    error_code: str | None = None
    error_message: str | None = None
    correlation_id: str | None = None
    idempotent_replay: bool = False


@dataclass(slots=True)
class PendingCommandProcessingResult:
    character_id: UUID
    processed: int
    applied: int
    failed: int
    remaining: int
    results: list[InventoryTransactionResult]


def compute_payload_hash(
    *,
    character_id: UUID,
    operation: str,
    item: NormalizedItemReference,
    quantity: int,
    reason: str,
    created_by: str,
) -> str:
    canonical = {
        "characterId": str(character_id),
        "operation": operation,
        "item": item.as_dict(),
        "quantity": int(quantity),
        "reason": reason,
        "createdBy": created_by,
    }
    raw = json.dumps(canonical, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


class InventoryTransactionService:
    def __init__(
        self,
        db: AsyncSession,
        redis: Any,
        adapter: GameInventoryAdapter,
        *,
        catalog: ItemCatalogService | None = None,
        audit: InventoryAuditService | None = None,
        lock: InventoryDistributedLock | None = None,
        max_quantity: int = MAX_QUANTITY,
    ) -> None:
        self._db = db
        self._redis = redis
        self._adapter = adapter
        self._catalog = catalog or ItemCatalogService(db)
        self._audit = audit or InventoryAuditService(db)
        self._lock = lock or InventoryDistributedLock(redis)
        self._max_quantity = max_quantity

    async def grant_item(
        self,
        *,
        character_id: UUID,
        item: dict[str, Any] | NormalizedItemReference,
        quantity: int,
        actor: InventoryOperationActor,
        reason: str,
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> InventoryTransactionResult:
        return await self._mutate(
            character_id=character_id,
            item=item,
            quantity=quantity,
            actor=actor,
            reason=reason,
            idempotency_key=idempotency_key,
            correlation_id=correlation_id,
            operation=InventoryItemOperation.ADD,
            transaction_type=InventoryTransactionType.ADMIN_GRANT,
            allow_remove_equipped=False,
        )

    async def remove_item(
        self,
        *,
        character_id: UUID,
        item: dict[str, Any] | NormalizedItemReference,
        quantity: int,
        actor: InventoryOperationActor,
        reason: str,
        idempotency_key: str,
        correlation_id: str | None = None,
        allow_remove_equipped: bool = False,
    ) -> InventoryTransactionResult:
        return await self._mutate(
            character_id=character_id,
            item=item,
            quantity=quantity,
            actor=actor,
            reason=reason,
            idempotency_key=idempotency_key,
            correlation_id=correlation_id,
            operation=InventoryItemOperation.REMOVE,
            transaction_type=InventoryTransactionType.ADMIN_REMOVE,
            allow_remove_equipped=allow_remove_equipped,
        )

    async def process_pending_commands(self, character_id: UUID) -> PendingCommandProcessingResult:
        processing_key = f"inventory:processing:{character_id}"
        token = str(new_uuid7())
        acquired = await self._redis.set(processing_key, token, nx=True, ex=60)
        if not acquired:
            return PendingCommandProcessingResult(
                character_id=character_id,
                processed=0,
                applied=0,
                failed=0,
                remaining=-1,
                results=[],
            )
        try:
            cmds = (
                await self._db.scalars(
                    select(InventoryCommandRow)
                    .where(
                        InventoryCommandRow.character_id == character_id,
                        InventoryCommandRow.status.in_(
                            [
                                InventoryCommandStatusDb.PENDING,
                                InventoryCommandStatusDb.QUEUED,
                                InventoryCommandStatusDb.FAILED,
                            ]
                        ),
                    )
                    .order_by(InventoryCommandRow.created_at.asc())
                )
            ).all()
            results: list[InventoryTransactionResult] = []
            applied = failed = 0
            for cmd in cmds:
                if cmd.status == InventoryCommandStatusDb.CANCELLED:
                    continue
                if cmd.next_attempt_at and cmd.next_attempt_at > utcnow():
                    continue
                result = await self._apply_command(cmd)
                results.append(result)
                if result.status == InventoryTransactionStatus.APPLIED.value:
                    applied += 1
                elif result.status in {
                    InventoryTransactionStatus.FAILED.value,
                    InventoryTransactionStatus.REQUIRES_RECONCILIATION.value,
                }:
                    failed += 1
            remaining = (
                await self._db.scalars(
                    select(InventoryCommandRow).where(
                        InventoryCommandRow.character_id == character_id,
                        InventoryCommandRow.status.in_(
                            [InventoryCommandStatusDb.PENDING, InventoryCommandStatusDb.QUEUED]
                        ),
                    )
                )
            ).all()
            return PendingCommandProcessingResult(
                character_id=character_id,
                processed=len(results),
                applied=applied,
                failed=failed,
                remaining=len(list(remaining)),
                results=results,
            )
        finally:
            current = await self._redis.get(processing_key)
            text = current.decode() if isinstance(current, bytes) else current
            if text == token:
                await self._redis.delete(processing_key)

    async def cancel_command(
        self,
        character_id: UUID,
        command_id: UUID,
        *,
        reason: str | None = None,
        actor: InventoryOperationActor | None = None,
    ) -> InventoryCommandRow:
        if reason is not None and len(reason.strip()) < 3:
            raise ValueError("REASON_REQUIRED")
        cmd = await self._db.get(InventoryCommandRow, command_id)
        if cmd is None or cmd.character_id != character_id:
            raise LookupError("COMMAND_NOT_FOUND")
        if cmd.status not in {
            InventoryCommandStatusDb.PENDING,
            InventoryCommandStatusDb.QUEUED,
        }:
            raise ValueError("COMMAND_NOT_CANCELLABLE")
        if cmd.transaction_id:
            tx = await self._db.get(InventoryTransactionRow, cmd.transaction_id)
            if tx and tx.status == InventoryTransactionStatusDb.APPLYING:
                raise ValueError("COMMAND_ALREADY_PROCESSING")
            if tx and tx.status == InventoryTransactionStatusDb.APPLIED:
                raise ValueError("COMMAND_ALREADY_APPLIED")
            if tx and tx.status == InventoryTransactionStatusDb.REQUIRES_RECONCILIATION:
                raise ValueError("COMMAND_RESULT_UNCERTAIN")
            if tx and tx.status in {
                InventoryTransactionStatusDb.QUEUED,
                InventoryTransactionStatusDb.PENDING,
                InventoryTransactionStatusDb.VALIDATING,
            }:
                tx.status = InventoryTransactionStatusDb.CANCELLED
                if reason:
                    tx.reason = (tx.reason or "") + f" | cancel: {reason.strip()}"
        cmd.status = InventoryCommandStatusDb.CANCELLED
        await self._audit.log(
            action="inventory.command.cancelled",
            character_id=character_id,
            transaction_id=cmd.transaction_id,
            command_id=cmd.id,
            status="CANCELLED",
            reason=reason,
            actor_account_id=actor.account_id if actor else None,
            created_by_type=actor.created_by_type.value if actor else None,
            created_by_id=actor.created_by_id if actor else None,
        )
        await self._db.flush()
        return cmd

    async def get_transaction(self, transaction_id: UUID) -> InventoryTransactionRow | None:
        return await self._db.get(InventoryTransactionRow, transaction_id)

    async def list_commands(
        self,
        character_id: UUID,
        *,
        status: str | None = None,
        operation: str | None = None,
        date_from: datetime | None = None,
        date_to: datetime | None = None,
    ) -> list[InventoryCommandRow]:
        stmt = (
            select(InventoryCommandRow)
            .where(InventoryCommandRow.character_id == character_id)
            .order_by(InventoryCommandRow.created_at.desc())
            .limit(200)
        )
        if status:
            stmt = stmt.where(InventoryCommandRow.status == status)
        if date_from:
            stmt = stmt.where(InventoryCommandRow.created_at >= date_from)
        if date_to:
            stmt = stmt.where(InventoryCommandRow.created_at <= date_to)
        rows = list((await self._db.scalars(stmt)).all())
        if operation:
            op_upper = operation.strip().upper()
            filtered: list[InventoryCommandRow] = []
            for row in rows:
                payload = row.payload_json or {}
                op = str(payload.get("operation") or "").upper()
                if op == op_upper:
                    filtered.append(row)
                    continue
                if row.transaction_id:
                    tx = await self._db.get(InventoryTransactionRow, row.transaction_id)
                    if tx and str(tx.transaction_type).upper() == op_upper:
                        filtered.append(row)
            return filtered
        return rows

    async def _mutate(
        self,
        *,
        character_id: UUID,
        item: dict[str, Any] | NormalizedItemReference,
        quantity: int,
        actor: InventoryOperationActor,
        reason: str,
        idempotency_key: str,
        correlation_id: str | None,
        operation: InventoryItemOperation,
        transaction_type: InventoryTransactionType,
        allow_remove_equipped: bool,
    ) -> InventoryTransactionResult:
        if not reason or not reason.strip():
            raise ValueError("REASON_REQUIRED")
        if quantity <= 0:
            raise ValueError("INVALID_QUANTITY")
        if quantity > self._max_quantity:
            raise ValueError("QUANTITY_LIMIT")
        if not idempotency_key or not idempotency_key.strip():
            raise ValueError("IDEMPOTENCY_KEY_REQUIRED")

        if isinstance(item, NormalizedItemReference):
            ref = item
        else:
            ref = normalize_item_reference(
                base_id=item.get("baseId", item.get("base_id")),
                plugin_name=item.get("pluginName", item.get("plugin_name")),
                editor_id=item.get("editorId", item.get("editor_id")),
            )

        catalog_item = await self._catalog.resolve(ref.base_id, plugin_name=ref.plugin_name)
        if catalog_item.admin_only and not actor.can_grant_admin_only:
            raise PermissionError("ADMIN_ONLY_ITEM")

        character = await self._db.get(Character, character_id)
        if character is None:
            raise LookupError("CHARACTER_NOT_FOUND")

        corr = correlation_id or str(new_uuid7())
        payload_hash = compute_payload_hash(
            character_id=character_id,
            operation=operation.value,
            item=ref,
            quantity=quantity,
            reason=reason.strip(),
            created_by=f"{actor.created_by_type.value}:{actor.created_by_id}",
        )

        existing = await self._db.scalar(
            select(InventoryTransactionRow).where(InventoryTransactionRow.idempotency_key == idempotency_key)
        )
        if existing:
            if existing.payload_hash and existing.payload_hash != payload_hash:
                raise ValueError("IDEMPOTENCY_PAYLOAD_CONFLICT")
            return await self._result_from_tx(existing, idempotent_replay=True)

        tx = InventoryTransactionRow(
            id=new_uuid7(),
            transaction_type=InventoryTransactionTypeDb(transaction_type.value),
            status=InventoryTransactionStatusDb.PENDING,
            source_character_id=character_id if operation == InventoryItemOperation.REMOVE else None,
            target_character_id=character_id if operation == InventoryItemOperation.ADD else character_id,
            created_by_type=actor.created_by_type.value,
            created_by_id=actor.created_by_id,
            idempotency_key=idempotency_key.strip(),
            payload_hash=payload_hash,
            correlation_id=corr,
            reason=reason.strip(),
            metadata_json={
                "item": ref.as_dict(),
                "quantity": quantity,
                "operation": operation.value,
                "allowRemoveEquipped": allow_remove_equipped,
            },
        )
        self._db.add(tx)
        # Flush parent first: without an ORM relationship, UoW can insert
        # inventory_transaction_items before inventory_transactions and trip the FK.
        try:
            await self._db.flush()
        except IntegrityError:
            await self._db.rollback()
            existing = await self._db.scalar(
                select(InventoryTransactionRow).where(InventoryTransactionRow.idempotency_key == idempotency_key)
            )
            if existing is None:
                raise
            if existing.payload_hash and existing.payload_hash != payload_hash:
                raise ValueError("IDEMPOTENCY_PAYLOAD_CONFLICT")
            return await self._result_from_tx(existing, idempotent_replay=True)

        self._db.add(
            InventoryTransactionItemRow(
                id=new_uuid7(),
                transaction_id=tx.id,
                base_id=ref.base_id,
                plugin_name=ref.plugin_name,
                editor_id=ref.editor_id,
                quantity=quantity,
                operation=operation.value,
            )
        )
        await self._db.flush()

        await self._audit.log(
            action="inventory.transaction.created",
            character_id=character_id,
            transaction_id=tx.id,
            correlation_id=corr,
            actor_account_id=actor.account_id,
            operation=operation.value,
            created_by_type=actor.created_by_type.value,
            created_by_id=actor.created_by_id,
            base_id=ref.base_id,
            requested_quantity=quantity,
            status="PENDING",
            reason=reason,
            ip_hash=actor.ip_hash,
        )

        tx.status = InventoryTransactionStatusDb.VALIDATING
        await self._db.flush()

        online = await is_character_online(self._redis, character_id)
        profile = await self._db.scalar(select(EngineProfile).where(EngineProfile.character_id == character_id))
        if not online or profile is None:
            return await self._queue_offline(
                tx=tx,
                character_id=character_id,
                ref=ref,
                quantity=quantity,
                operation=operation,
                allow_remove_equipped=allow_remove_equipped,
                actor=actor,
                corr=corr,
            )

        return await self._apply_online(
            tx=tx,
            character_id=character_id,
            profile_id=int(profile.profile_id),
            ref=ref,
            quantity=quantity,
            operation=operation,
            allow_remove_equipped=allow_remove_equipped,
            actor=actor,
            corr=corr,
        )

    async def _queue_offline(
        self,
        *,
        tx: InventoryTransactionRow,
        character_id: UUID,
        ref: NormalizedItemReference,
        quantity: int,
        operation: InventoryItemOperation,
        allow_remove_equipped: bool,
        actor: InventoryOperationActor,
        corr: str,
    ) -> InventoryTransactionResult:
        cmd = InventoryCommandRow(
            id=new_uuid7(),
            character_id=character_id,
            transaction_id=tx.id,
            status=InventoryCommandStatusDb.PENDING,
            payload_json={
                "operation": operation.value,
                "item": ref.as_dict(),
                "quantity": quantity,
                "allowRemoveEquipped": allow_remove_equipped,
                "transactionId": str(tx.id),
                "correlationId": corr,
            },
            attempts=0,
            max_attempts=DEFAULT_COMMAND_MAX_ATTEMPTS,
        )
        self._db.add(cmd)
        tx.status = InventoryTransactionStatusDb.QUEUED
        await self._audit.log(
            action="inventory.command.pending",
            character_id=character_id,
            transaction_id=tx.id,
            command_id=cmd.id,
            correlation_id=corr,
            actor_account_id=actor.account_id,
            operation=operation.value,
            created_by_type=actor.created_by_type.value,
            created_by_id=actor.created_by_id,
            base_id=ref.base_id,
            requested_quantity=quantity,
            status="QUEUED",
            reason=tx.reason,
            ip_hash=actor.ip_hash,
        )
        await self._db.flush()
        return InventoryTransactionResult(
            transaction_id=tx.id,
            status=InventoryTransactionStatus.QUEUED.value,
            character_online=False,
            command_id=cmd.id,
            command_status=InventoryCommandStatus.PENDING.value,
            base_id=ref.base_id,
            correlation_id=corr,
        )

    async def _apply_online(
        self,
        *,
        tx: InventoryTransactionRow,
        character_id: UUID,
        profile_id: int,
        ref: NormalizedItemReference,
        quantity: int,
        operation: InventoryItemOperation,
        allow_remove_equipped: bool,
        actor: InventoryOperationActor,
        corr: str,
        command: InventoryCommandRow | None = None,
    ) -> InventoryTransactionResult:
        prev_rev = await self._latest_revision(character_id)
        handle = None
        try:
            handle = await self._lock.acquire(character_id)
        except InventoryLockError as exc:
            if command is None:
                # Online request sem lock → enfileira para retry
                return await self._queue_offline(
                    tx=tx,
                    character_id=character_id,
                    ref=ref,
                    quantity=quantity,
                    operation=operation,
                    allow_remove_equipped=allow_remove_equipped,
                    actor=actor,
                    corr=corr,
                )
            command.attempts += 1
            command.last_error_code = exc.code
            command.last_error_message = str(exc)
            command.next_attempt_at = utcnow() + timedelta(seconds=2)
            if command.attempts >= command.max_attempts:
                command.status = InventoryCommandStatusDb.DEAD_LETTER
                tx.status = InventoryTransactionStatusDb.FAILED
                tx.error_code = "DEAD_LETTER"
            await self._db.flush()
            return InventoryTransactionResult(
                transaction_id=tx.id,
                status=tx.status.value,
                character_online=True,
                command_id=command.id if command else None,
                error_code=exc.code,
                error_message=str(exc),
                correlation_id=corr,
            )

        try:
            # Reconfirmar online + profile fresco sob lock
            if not await is_character_online(self._redis, character_id):
                tx.status = InventoryTransactionStatusDb.QUEUED
                if command is None:
                    return await self._queue_offline(
                        tx=tx,
                        character_id=character_id,
                        ref=ref,
                        quantity=quantity,
                        operation=operation,
                        allow_remove_equipped=allow_remove_equipped,
                        actor=actor,
                        corr=corr,
                    )
                command.status = InventoryCommandStatusDb.PENDING
                await self._db.flush()
                return InventoryTransactionResult(
                    transaction_id=tx.id,
                    status="QUEUED",
                    character_online=False,
                    command_id=command.id,
                    command_status="PENDING",
                    correlation_id=corr,
                )

            profile = await self._db.scalar(
                select(EngineProfile).where(EngineProfile.character_id == character_id)
            )
            if profile is None:
                raise LookupError("PROFILE_NOT_FOUND")
            profile_id = int(profile.profile_id)

            tx.status = InventoryTransactionStatusDb.APPLYING
            if command:
                command.status = InventoryCommandStatusDb.APPLYING
                command.attempts += 1
            await self._db.flush()

            await self._audit.log(
                action="inventory.transaction.applying",
                character_id=character_id,
                transaction_id=tx.id,
                command_id=command.id if command else None,
                correlation_id=corr,
                profile_id=profile_id,
                operation=operation.value,
                base_id=ref.base_id,
                requested_quantity=quantity,
                status="APPLYING",
                reason=tx.reason,
                actor_account_id=actor.account_id,
                created_by_type=actor.created_by_type.value,
                created_by_id=actor.created_by_id,
                ip_hash=actor.ip_hash,
            )

            mutation = GameItemMutation(
                base_id=ref.base_id,
                quantity=quantity,
                plugin_name=ref.plugin_name,
                editor_id=ref.editor_id,
                metadata={
                    "commandId": str(command.id if command else new_uuid7()),
                    "transactionId": str(tx.id),
                    "correlationId": corr,
                    "characterId": str(character_id),
                    "allowRemoveEquipped": allow_remove_equipped,
                },
            )

            if operation == InventoryItemOperation.ADD:
                result = await self._adapter.add_item(profile_id, mutation)
            else:
                result = await self._adapter.remove_item(profile_id, mutation)

            uncertain = result.error_code in {"TIMEOUT", "CONFIRMATION_FAILED"} or (
                not result.success and result.error_code is None and result.current_quantity is None
            )

            if result.success:
                tx.status = InventoryTransactionStatusDb.APPLIED
                tx.applied_at = utcnow()
                tx.error_code = None
                tx.error_message = None
                if command:
                    command.status = InventoryCommandStatusDb.APPLIED
                    command.applied_at = utcnow()
                    command.last_error_code = None
                    command.last_error_message = None
                revision = await self._persist_snapshot_from_result(
                    character_id=character_id,
                    profile_id=profile_id,
                    result=result,
                )
                await self._audit.log(
                    action="inventory.transaction.applied",
                    character_id=character_id,
                    transaction_id=tx.id,
                    command_id=command.id if command else None,
                    correlation_id=corr,
                    profile_id=profile_id,
                    operation=operation.value,
                    base_id=ref.base_id,
                    requested_quantity=quantity,
                    previous_quantity=result.previous_quantity,
                    current_quantity=result.current_quantity,
                    status="APPLIED",
                    reason=tx.reason,
                    actor_account_id=actor.account_id,
                    created_by_type=actor.created_by_type.value,
                    created_by_id=actor.created_by_id,
                    ip_hash=actor.ip_hash,
                    metadata={"revision": revision},
                )
                await self._db.flush()
                return InventoryTransactionResult(
                    transaction_id=tx.id,
                    status=InventoryTransactionStatus.APPLIED.value,
                    character_online=True,
                    previous_revision=prev_rev,
                    current_revision=revision,
                    command_id=command.id if command else None,
                    command_status=command.status.value if command else None,
                    previous_quantity=result.previous_quantity,
                    current_quantity=result.current_quantity,
                    base_id=ref.base_id,
                    correlation_id=corr,
                )

            if result.error_code == "PLAYER_OFFLINE":
                tx.status = InventoryTransactionStatusDb.QUEUED
                if command is None:
                    return await self._queue_offline(
                        tx=tx,
                        character_id=character_id,
                        ref=ref,
                        quantity=quantity,
                        operation=operation,
                        allow_remove_equipped=allow_remove_equipped,
                        actor=actor,
                        corr=corr,
                    )
                command.status = InventoryCommandStatusDb.PENDING
                command.last_error_code = "PLAYER_OFFLINE"
                await self._db.flush()
                return InventoryTransactionResult(
                    transaction_id=tx.id,
                    status="QUEUED",
                    character_online=False,
                    command_id=command.id,
                    command_status="PENDING",
                    correlation_id=corr,
                )

            if uncertain:
                tx.status = InventoryTransactionStatusDb.REQUIRES_RECONCILIATION
                tx.error_code = result.error_code or "REQUIRES_RECONCILIATION"
                tx.error_message = result.error_message
                if command:
                    command.status = InventoryCommandStatusDb.REQUIRES_RECONCILIATION
                    command.last_error_code = tx.error_code
                    command.last_error_message = tx.error_message
                await self._audit.log(
                    action="inventory.transaction.requires_reconciliation",
                    character_id=character_id,
                    transaction_id=tx.id,
                    command_id=command.id if command else None,
                    correlation_id=corr,
                    profile_id=profile_id,
                    operation=operation.value,
                    base_id=ref.base_id,
                    requested_quantity=quantity,
                    previous_quantity=result.previous_quantity,
                    current_quantity=result.current_quantity,
                    status="REQUIRES_RECONCILIATION",
                    error_code=tx.error_code,
                    error_message=tx.error_message,
                    reason=tx.reason,
                    actor_account_id=actor.account_id,
                    metadata={"observedEntries": len(result.entries)},
                )
                await self._db.flush()
                return InventoryTransactionResult(
                    transaction_id=tx.id,
                    status=InventoryTransactionStatus.REQUIRES_RECONCILIATION.value,
                    character_online=True,
                    previous_quantity=result.previous_quantity,
                    current_quantity=result.current_quantity,
                    base_id=ref.base_id,
                    error_code=tx.error_code,
                    error_message=tx.error_message,
                    correlation_id=corr,
                    command_id=command.id if command else None,
                )

            # Falha segura (antes da escrita ou validação)
            tx.status = InventoryTransactionStatusDb.FAILED
            tx.error_code = result.error_code or "FAILED"
            tx.error_message = result.error_message
            if command:
                command.last_error_code = tx.error_code
                command.last_error_message = tx.error_message
                if command.attempts >= command.max_attempts:
                    command.status = InventoryCommandStatusDb.DEAD_LETTER
                else:
                    command.status = InventoryCommandStatusDb.FAILED
                    command.next_attempt_at = utcnow() + timedelta(seconds=3 * command.attempts)
            await self._audit.log(
                action="inventory.transaction.failed",
                character_id=character_id,
                transaction_id=tx.id,
                command_id=command.id if command else None,
                correlation_id=corr,
                profile_id=profile_id,
                operation=operation.value,
                base_id=ref.base_id,
                requested_quantity=quantity,
                previous_quantity=result.previous_quantity,
                current_quantity=result.current_quantity,
                status="FAILED",
                error_code=tx.error_code,
                error_message=tx.error_message,
                reason=tx.reason,
                actor_account_id=actor.account_id,
            )
            await self._db.flush()
            return InventoryTransactionResult(
                transaction_id=tx.id,
                status=InventoryTransactionStatus.FAILED.value,
                character_online=True,
                previous_quantity=result.previous_quantity,
                current_quantity=result.current_quantity,
                base_id=ref.base_id,
                error_code=tx.error_code,
                error_message=tx.error_message,
                correlation_id=corr,
                command_id=command.id if command else None,
            )
        finally:
            if handle is not None:
                await self._lock.release(handle)

    async def _apply_command(self, cmd: InventoryCommandRow) -> InventoryTransactionResult:
        tx = await self._db.get(InventoryTransactionRow, cmd.transaction_id) if cmd.transaction_id else None
        if tx is None:
            cmd.status = InventoryCommandStatusDb.DEAD_LETTER
            cmd.last_error_code = "TX_MISSING"
            await self._db.flush()
            return InventoryTransactionResult(
                transaction_id=cmd.transaction_id or cmd.id,
                status="FAILED",
                character_online=True,
                error_code="TX_MISSING",
                command_id=cmd.id,
            )
        payload = cmd.payload_json or {}
        ref = normalize_item_reference(
            base_id=payload.get("item", {}).get("baseId"),
            plugin_name=payload.get("item", {}).get("pluginName"),
            editor_id=payload.get("item", {}).get("editorId"),
        )
        operation = InventoryItemOperation(payload.get("operation") or "ADD")
        quantity = int(payload.get("quantity") or 0)
        allow_remove_equipped = bool(payload.get("allowRemoveEquipped"))
        actor = InventoryOperationActor(
            created_by_type=CreatedByType.SYSTEM,
            created_by_id=tx.created_by_id or "system",
        )
        try:
            actor.created_by_type = CreatedByType(tx.created_by_type)
        except ValueError:
            actor.created_by_type = CreatedByType.SYSTEM
        if actor.created_by_type == CreatedByType.ADMIN and tx.created_by_id:
            try:
                actor.account_id = UUID(tx.created_by_id)
            except ValueError:
                actor.account_id = None

        profile = await self._db.scalar(
            select(EngineProfile).where(EngineProfile.character_id == cmd.character_id)
        )
        if profile is None:
            cmd.status = InventoryCommandStatusDb.PENDING
            await self._db.flush()
            return InventoryTransactionResult(
                transaction_id=tx.id,
                status="QUEUED",
                character_online=False,
                command_id=cmd.id,
                command_status="PENDING",
            )
        return await self._apply_online(
            tx=tx,
            character_id=cmd.character_id,
            profile_id=int(profile.profile_id),
            ref=ref,
            quantity=quantity,
            operation=operation,
            allow_remove_equipped=allow_remove_equipped,
            actor=actor,
            corr=tx.correlation_id,
            command=cmd,
        )

    async def _latest_revision(self, character_id: UUID) -> int:
        rev = await self._db.scalar(
            select(InventorySnapshotRow.revision)
            .where(InventorySnapshotRow.character_id == character_id)
            .order_by(InventorySnapshotRow.revision.desc())
            .limit(1)
        )
        return int(rev or 0)

    async def _persist_snapshot_from_result(
        self,
        *,
        character_id: UUID,
        profile_id: int,
        result: Any,
    ) -> int:
        revision = await self._latest_revision(character_id) + 1
        items_json = [
            {
                "baseId": e.base_id,
                "quantity": e.count,
                "worn": e.worn,
                "wornLeft": e.worn_left,
                "health": e.health,
                "enchantmentId": e.enchantment_id,
                "displayName": e.name,
                "metadata": e.extra,
            }
            for e in (result.entries or [])
        ]
        self._db.add(
            InventorySnapshotRow(
                id=new_uuid7(),
                character_id=character_id,
                revision=revision,
                source=InventorySnapshotSourceDb.SKYMP_LIVE,
                profile_id=profile_id,
                items_json=items_json,
                metadata_json={"source": InventorySnapshotSource.SKYMP_LIVE.value},
                captured_at=utcnow(),
            )
        )
        return revision

    async def _result_from_tx(
        self, tx: InventoryTransactionRow, *, idempotent_replay: bool
    ) -> InventoryTransactionResult:
        cmd = await self._db.scalar(
            select(InventoryCommandRow)
            .where(InventoryCommandRow.transaction_id == tx.id)
            .order_by(InventoryCommandRow.created_at.desc())
            .limit(1)
        )
        meta = tx.metadata_json or {}
        return InventoryTransactionResult(
            transaction_id=tx.id,
            status=tx.status.value,
            character_online=tx.status == InventoryTransactionStatusDb.APPLIED,
            command_id=cmd.id if cmd else None,
            command_status=cmd.status.value if cmd else None,
            base_id=(meta.get("item") or {}).get("baseId"),
            previous_quantity=None,
            current_quantity=None,
            error_code=tx.error_code,
            error_message=tx.error_message,
            correlation_id=tx.correlation_id,
            idempotent_replay=idempotent_replay,
        )
