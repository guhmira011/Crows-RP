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
from app.domain.inventory.errors import (
    DUNGEON_NOT_CLEARED,
    IDEMPOTENCY_KEY_REQUIRED,
    IDEMPOTENCY_PAYLOAD_CONFLICT,
    INVALID_QUANTITY,
    QUANTITY_LIMIT,
    REASON_REQUIRED,
    InventoryError,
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
from app.services.inventory import metrics as inv_metrics
from app.services.inventory.audit import InventoryAuditService
from app.services.inventory.catalog import ItemCatalogService
from app.services.inventory.container_loot import ContainerLootStore
from app.services.inventory.lock import InventoryDistributedLock, InventoryLockError
from app.services.inventory.runtime import InventoryRuntimeAdapter
from app.services.inventory.store import AuthoritativeInventoryStore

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
    canonical_id: str | None = None
    player_entries: list[dict[str, Any]] | None = None
    container_entries: list[dict[str, Any]] | None = None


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
        self._store = AuthoritativeInventoryStore(db)
        self._containers = ContainerLootStore(db)
        self._runtime = InventoryRuntimeAdapter(adapter, redis)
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

    async def take_from_container(
        self,
        *,
        character_id: UUID,
        item: dict[str, Any] | NormalizedItemReference,
        quantity: int,
        actor: InventoryOperationActor,
        reason: str,
        idempotency_key: str,
        dungeon_id: str,
        generation: int,
        container_id: int | str,
        dungeon_state: str | None = None,
        correlation_id: str | None = None,
    ) -> InventoryTransactionResult:
        if dungeon_state and str(dungeon_state).upper() != "CLEARED":
            raise InventoryError(DUNGEON_NOT_CLEARED, "Take só é permitido com dungeon CLEARED")
        return await self._mutate(
            character_id=character_id,
            item=item,
            quantity=quantity,
            actor=actor,
            reason=reason,
            idempotency_key=idempotency_key,
            correlation_id=correlation_id,
            operation=InventoryItemOperation.ADD,
            transaction_type=InventoryTransactionType.CONTAINER_TAKE,
            allow_remove_equipped=False,
            source_type="CONTAINER",
            source_id=f"{dungeon_id}:{generation}:{container_id}",
            destination_type="CHARACTER",
            destination_id=str(character_id),
            container_take={
                "dungeonId": dungeon_id,
                "generation": int(generation),
                "containerId": str(container_id),
            },
        )

    async def register_dungeon_rewards(
        self,
        *,
        dungeon_id: str,
        generation: int,
        loot_seed: int | None,
        containers: list[dict[str, Any]],
        actor: InventoryOperationActor,
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> dict[str, Any]:
        existing = await self._db.scalar(
            select(InventoryTransactionRow).where(InventoryTransactionRow.idempotency_key == idempotency_key)
        )
        if existing:
            return {
                "ok": True,
                "idempotentReplay": True,
                "transactionId": str(existing.id),
                "generation": generation,
            }
        validated: list[dict[str, Any]] = []
        for container in containers:
            items_out: list[dict[str, Any]] = []
            for raw in container.get("items") or []:
                ref = normalize_item_reference(
                    base_id=raw.get("baseId", raw.get("base_id")),
                    plugin_name=raw.get("pluginName", raw.get("plugin_name")),
                    form_desc=raw.get("baseFormDesc") or raw.get("formDesc"),
                )
                try:
                    await self._catalog.validate_item_definition(
                        ref,
                        source=InventoryTransactionType.DUNGEON_REWARD,
                        quantity=int(raw.get("count") or raw.get("quantity") or 0),
                    )
                except InventoryError as exc:
                    logger.info(
                        "inventory_item_rejected dungeon=%s generation=%s item=%s code=%s",
                        dungeon_id,
                        generation,
                        ref.canonical_id,
                        exc.code,
                    )
                    inv_metrics.inc("inventory_unknown_items_total")
                    continue
                qty = int(raw.get("count") or raw.get("quantity") or 0)
                if qty <= 0:
                    continue
                items_out.append({"ref": ref, "quantity": qty})
            validated.append({"containerId": container.get("containerId"), "items": items_out})

        tx = InventoryTransactionRow(
            id=new_uuid7(),
            transaction_type=InventoryTransactionTypeDb.DUNGEON_REWARD,
            status=InventoryTransactionStatusDb.APPLIED,
            created_by_type=actor.created_by_type.value,
            created_by_id=actor.created_by_id,
            source_type="DUNGEON",
            source_id=f"{dungeon_id}:{generation}",
            idempotency_key=idempotency_key.strip(),
            correlation_id=correlation_id or str(new_uuid7()),
            reason=f"Dungeon reward {dungeon_id} gen {generation}",
            applied_at=utcnow(),
            committed_at=utcnow(),
            metadata_json={
                "dungeonId": dungeon_id,
                "generation": generation,
                "lootSeed": loot_seed,
            },
        )
        self._db.add(tx)
        await self._db.flush()
        await self._containers.register_generation(
            dungeon_id=dungeon_id,
            generation=generation,
            loot_seed=loot_seed,
            containers=validated,
            metadata={"transactionId": str(tx.id)},
        )
        logger.info(
            "inventory_transaction_committed type=DUNGEON_REWARD dungeon=%s generation=%s",
            dungeon_id,
            generation,
        )
        inv_metrics.inc("inventory_transactions_total")
        return {
            "ok": True,
            "idempotentReplay": False,
            "transactionId": str(tx.id),
            "generation": generation,
            "containers": [
                {
                    "containerId": c["containerId"],
                    "items": [
                        {"baseId": i["ref"].base_id, "count": i["quantity"], "canonicalId": i["ref"].canonical_id}
                        for i in c["items"]
                    ],
                }
                for c in validated
            ],
        }

    async def drop_item(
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
        """Preparado para DROP server-side: remove autoridade primeiro; spawn world fica para fase seguinte."""
        return await self._mutate(
            character_id=character_id,
            item=item,
            quantity=quantity,
            actor=actor,
            reason=reason,
            idempotency_key=idempotency_key,
            correlation_id=correlation_id,
            operation=InventoryItemOperation.REMOVE,
            transaction_type=InventoryTransactionType.DROP,
            allow_remove_equipped=allow_remove_equipped,
            source_type="CHARACTER",
            source_id=str(character_id),
            destination_type="WORLD",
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

    async def settle_trade(
        self,
        *,
        trade_session_id: UUID,
        settlement_id: UUID,
        character_a_id: UUID,
        character_b_id: UUID,
        a_offers: list[tuple[NormalizedItemReference, int]],
        b_offers: list[tuple[NormalizedItemReference, int]],
        actor: InventoryOperationActor,
        correlation_id: str,
        fail_after_consume: bool = False,
    ) -> dict[str, Any]:
        """Settlement atômico TRADE: consume reservas e transfere ownership. Sem commit."""
        existing = await self._db.scalar(
            select(InventoryTransactionRow).where(
                InventoryTransactionRow.idempotency_key == f"trade-settle:{settlement_id}"
            )
        )
        if existing and existing.status == InventoryTransactionStatusDb.APPLIED:
            return {
                "transactionId": existing.id,
                "idempotentReplay": True,
                "charactersToSync": [character_a_id, character_b_id],
                "settlementId": settlement_id,
                "correlationId": correlation_id,
            }

        for ref, qty in (*a_offers, *b_offers):
            if qty <= 0:
                raise InventoryError(INVALID_QUANTITY, "Quantidade de oferta inválida")
            await self._catalog.validate_item_definition(ref, source=InventoryTransactionType.TRADE, quantity=qty)

        tx = InventoryTransactionRow(
            id=new_uuid7(),
            transaction_type=InventoryTransactionTypeDb.TRADE,
            status=InventoryTransactionStatusDb.APPLYING,
            source_character_id=character_a_id,
            target_character_id=character_b_id,
            created_by_type=actor.created_by_type.value,
            created_by_id=actor.created_by_id,
            source_type="TRADE",
            source_id=str(trade_session_id),
            destination_type="TRADE",
            destination_id=str(settlement_id),
            idempotency_key=f"trade-settle:{settlement_id}",
            correlation_id=correlation_id,
            reason=f"TRADE settlement {trade_session_id}",
            metadata_json={
                "tradeSessionId": str(trade_session_id),
                "settlementId": str(settlement_id),
                "characterA": str(character_a_id),
                "characterB": str(character_b_id),
            },
        )
        self._db.add(tx)
        await self._db.flush()

        row_keys: list[tuple[str, str, UUID, NormalizedItemReference]] = []
        for cid, offers in ((character_a_id, a_offers), (character_b_id, b_offers)):
            for ref, qty in offers:
                row_keys.append((str(cid), ref.canonical_id, cid, ref))
            for ref, qty in (b_offers if cid == character_a_id else a_offers):
                row_keys.append((str(cid), ref.canonical_id, cid, ref))
        seen: set[tuple[str, str]] = set()
        ordered: list[tuple[UUID, NormalizedItemReference]] = []
        for key_c, key_i, cid, ref in sorted(row_keys, key=lambda x: (x[0], x[1])):
            marker = (key_c, key_i)
            if marker in seen:
                continue
            seen.add(marker)
            ordered.append((cid, ref))
        for cid, ref in ordered:
            await self._store.get_entry(cid, ref, for_update=True)

        for ref, qty in a_offers:
            self._db.add(
                InventoryTransactionItemRow(
                    id=new_uuid7(),
                    transaction_id=tx.id,
                    base_id=ref.base_id,
                    plugin_name=ref.plugin,
                    quantity=qty,
                    operation=InventoryItemOperation.REMOVE.value,
                    metadata_json={"characterId": str(character_a_id), "canonicalId": ref.canonical_id, "side": "A"},
                )
            )
            await self._store.consume_reserved(character_a_id, ref, qty)
        for ref, qty in b_offers:
            self._db.add(
                InventoryTransactionItemRow(
                    id=new_uuid7(),
                    transaction_id=tx.id,
                    base_id=ref.base_id,
                    plugin_name=ref.plugin,
                    quantity=qty,
                    operation=InventoryItemOperation.REMOVE.value,
                    metadata_json={"characterId": str(character_b_id), "canonicalId": ref.canonical_id, "side": "B"},
                )
            )
            await self._store.consume_reserved(character_b_id, ref, qty)

        if fail_after_consume:
            raise InventoryError("TRADE_SETTLEMENT_INJECTED_FAILURE", "Falha injetada no settlement")

        for ref, qty in b_offers:
            self._db.add(
                InventoryTransactionItemRow(
                    id=new_uuid7(),
                    transaction_id=tx.id,
                    base_id=ref.base_id,
                    plugin_name=ref.plugin,
                    quantity=qty,
                    operation=InventoryItemOperation.ADD.value,
                    metadata_json={"characterId": str(character_a_id), "canonicalId": ref.canonical_id, "from": "B"},
                )
            )
            await self._store.add(character_a_id, ref, qty)
        for ref, qty in a_offers:
            self._db.add(
                InventoryTransactionItemRow(
                    id=new_uuid7(),
                    transaction_id=tx.id,
                    base_id=ref.base_id,
                    plugin_name=ref.plugin,
                    quantity=qty,
                    operation=InventoryItemOperation.ADD.value,
                    metadata_json={"characterId": str(character_b_id), "canonicalId": ref.canonical_id, "from": "A"},
                )
            )
            await self._store.add(character_b_id, ref, qty)

        now = utcnow()
        tx.status = InventoryTransactionStatusDb.APPLIED
        tx.applied_at = now
        tx.committed_at = now
        await self._persist_authoritative_snapshot(character_a_id)
        await self._persist_authoritative_snapshot(character_b_id)
        await self._audit.log(
            action="inventory.transaction.applied",
            character_id=character_a_id,
            transaction_id=tx.id,
            correlation_id=correlation_id,
            operation="TRADE",
            status="APPLIED",
            reason=tx.reason,
            metadata={"tradeSessionId": str(trade_session_id), "settlementId": str(settlement_id)},
        )
        await self._db.flush()
        logger.info(
            "inventory_transaction_committed type=TRADE session=%s settlement=%s",
            trade_session_id,
            settlement_id,
        )
        inv_metrics.inc("inventory_transactions_total")

        # Projeção runtime NÃO ocorre aqui — somente após COMMIT do settlement
        # via InventorySyncService.sync_character_inventory (mesmo pipeline do character-ready).
        return {
            "transactionId": tx.id,
            "idempotentReplay": False,
            "charactersToSync": [character_a_id, character_b_id],
            "settlementId": settlement_id,
            "correlationId": correlation_id,
        }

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
        source_type: str | None = None,
        source_id: str | None = None,
        destination_type: str | None = None,
        destination_id: str | None = None,
        container_take: dict[str, Any] | None = None,
    ) -> InventoryTransactionResult:
        if not reason or not reason.strip():
            raise ValueError(REASON_REQUIRED)
        if quantity <= 0:
            raise ValueError(INVALID_QUANTITY)
        if quantity > self._max_quantity:
            raise ValueError(QUANTITY_LIMIT)
        if not idempotency_key or not idempotency_key.strip():
            raise ValueError(IDEMPOTENCY_KEY_REQUIRED)

        if isinstance(item, NormalizedItemReference):
            ref = item
        else:
            ref = normalize_item_reference(
                base_id=item.get("baseId", item.get("base_id")),
                plugin_name=item.get("pluginName", item.get("plugin_name")),
                editor_id=item.get("editorId", item.get("editor_id")),
                canonical_id=item.get("canonicalId", item.get("canonical_id")),
                form_desc=item.get("formDesc", item.get("baseFormDesc")),
            )

        try:
            catalog_item = await self._catalog.validate_item_definition(
                ref, source=transaction_type, quantity=quantity
            )
        except InventoryError as exc:
            inv_metrics.inc("inventory_unknown_items_total")
            logger.info(
                "inventory_item_rejected character=%s item=%s code=%s",
                character_id,
                ref.canonical_id,
                exc.code,
            )
            raise ValueError(exc.code) from exc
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
            source_type=source_type,
            source_id=source_id,
            destination_type=destination_type,
            destination_id=destination_id,
            idempotency_key=idempotency_key.strip(),
            payload_hash=payload_hash,
            correlation_id=corr,
            reason=reason.strip(),
            metadata_json={
                "item": ref.as_dict(),
                "quantity": quantity,
                "operation": operation.value,
                "allowRemoveEquipped": allow_remove_equipped,
                "containerTake": container_take,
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
        logger.info(
            "inventory_transaction_started id=%s type=%s character=%s item=%s qty=%s",
            tx.id,
            transaction_type.value,
            character_id,
            ref.canonical_id,
            quantity,
        )
        inv_metrics.inc("inventory_transactions_total")

        return await self._commit_authoritative(
            tx=tx,
            character_id=character_id,
            ref=ref,
            quantity=quantity,
            operation=operation,
            actor=actor,
            corr=corr,
            container_take=container_take,
        )

    async def _commit_authoritative(
        self,
        *,
        tx: InventoryTransactionRow,
        character_id: UUID,
        ref: NormalizedItemReference,
        quantity: int,
        operation: InventoryItemOperation,
        actor: InventoryOperationActor,
        corr: str,
        container_take: dict[str, Any] | None = None,
        command: InventoryCommandRow | None = None,
    ) -> InventoryTransactionResult:
        prev_rev = await self._latest_revision(character_id)
        handle = None
        try:
            handle = await self._lock.acquire(character_id)
        except InventoryLockError as exc:
            tx.status = InventoryTransactionStatusDb.FAILED
            tx.error_code = exc.code
            tx.error_message = str(exc)
            if command:
                command.status = InventoryCommandStatusDb.FAILED
                command.last_error_code = exc.code
            await self._db.flush()
            inv_metrics.inc("inventory_transactions_failed_total")
            logger.info("inventory_transaction_failed id=%s code=%s", tx.id, exc.code)
            return InventoryTransactionResult(
                transaction_id=tx.id,
                status=tx.status.value,
                character_online=False,
                error_code=exc.code,
                error_message=str(exc),
                correlation_id=corr,
                command_id=command.id if command else None,
                canonical_id=ref.canonical_id,
                base_id=ref.base_id,
            )

        container_entries: list[dict[str, Any]] | None = None
        try:
            tx.status = InventoryTransactionStatusDb.APPLYING
            if command:
                command.status = InventoryCommandStatusDb.APPLYING
                command.attempts += 1
            await self._db.flush()

            if container_take:
                before_src, after_src = await self._containers.take(
                    dungeon_id=str(container_take["dungeonId"]),
                    generation=int(container_take["generation"]),
                    container_id=container_take["containerId"],
                    ref=ref,
                    quantity=quantity,
                )
                logger.info(
                    "container_take_success dungeon=%s gen=%s container=%s item=%s qty=%s remaining=%s",
                    container_take["dungeonId"],
                    container_take["generation"],
                    container_take["containerId"],
                    ref.canonical_id,
                    quantity,
                    after_src,
                )
                remaining_rows = await self._containers.list_container(
                    str(container_take["dungeonId"]),
                    int(container_take["generation"]),
                    container_take["containerId"],
                )
                container_entries = [
                    {"baseId": int(r.base_id), "count": int(r.remaining_quantity)}
                    for r in remaining_rows
                    if int(r.remaining_quantity) > 0
                ]

            if operation == InventoryItemOperation.ADD:
                previous_qty, current_qty = await self._store.add(character_id, ref, quantity)
            else:
                previous_qty, current_qty = await self._store.remove(character_id, ref, quantity)

            now = utcnow()
            tx.status = InventoryTransactionStatusDb.APPLIED
            tx.applied_at = now
            tx.committed_at = now
            tx.error_code = None
            tx.error_message = None
            if command:
                command.status = InventoryCommandStatusDb.APPLIED
                command.applied_at = now
                command.last_error_code = None
                command.last_error_message = None

            revision = await self._persist_authoritative_snapshot(character_id)
            await self._audit.log(
                action="inventory.transaction.applied",
                character_id=character_id,
                transaction_id=tx.id,
                command_id=command.id if command else None,
                correlation_id=corr,
                operation=operation.value,
                base_id=ref.base_id,
                requested_quantity=quantity,
                previous_quantity=previous_qty,
                current_quantity=current_qty,
                status="APPLIED",
                reason=tx.reason,
                actor_account_id=actor.account_id,
                created_by_type=actor.created_by_type.value,
                created_by_id=actor.created_by_id,
                ip_hash=actor.ip_hash,
                metadata={"revision": revision, "canonicalId": ref.canonical_id},
            )
            await self._db.flush()
            logger.info(
                "inventory_transaction_committed id=%s type=%s character=%s item=%s qty=%s",
                tx.id,
                tx.transaction_type.value,
                character_id,
                ref.canonical_id,
                quantity,
            )

            online = await is_character_online(self._redis, character_id)
            profile = await self._db.scalar(
                select(EngineProfile).where(EngineProfile.character_id == character_id)
            )
            player_entries = [
                {"baseId": int(e.base_id), "count": int(e.quantity), "canonicalId": e.canonical_item_id}
                for e in await self._store.list_entries(character_id)
            ]
            # Projeção event-driven: tenta sempre que houver profile (não depender só do Redis).
            # Admin grant/remove força dirty no client para a UI nativa atualizar.
            if profile is not None:
                tx_type = (
                    tx.transaction_type.value
                    if hasattr(tx.transaction_type, "value")
                    else str(tx.transaction_type)
                )
                if tx_type == InventoryTransactionType.ADMIN_GRANT.value:
                    proj_source = "admin-grant"
                elif tx_type == InventoryTransactionType.ADMIN_REMOVE.value:
                    proj_source = "admin-remove"
                else:
                    proj_source = "inventory-transaction"
                proj = await self._runtime.apply_inventory_projection(
                    int(profile.profile_id),
                    await self._store.list_entries(character_id),
                    metadata={
                        "commandId": str(command.id if command else new_uuid7()),
                        "transactionId": str(tx.id),
                        "correlationId": corr,
                        "characterId": str(character_id),
                        "source": proj_source,
                        "forceDirty": False,
                    },
                )
                projected_online = bool(proj.success)
                if not proj.success:
                    offline_codes = {"PLAYER_OFFLINE", "ACTOR_OFFLINE", "UNSUPPORTED"}
                    if (proj.error_code or "") in offline_codes:
                        # Autoridade no DB ok; client recebe no próximo login/character-ready.
                        logger.info(
                            "inventory_projection_deferred id=%s character=%s code=%s source=%s",
                            tx.id,
                            character_id,
                            proj.error_code,
                            proj_source,
                        )
                    else:
                        tx.status = InventoryTransactionStatusDb.REQUIRES_RECONCILIATION
                        tx.error_code = proj.error_code or "REQUIRES_RECONCILIATION"
                        tx.error_message = proj.error_message
                        if command:
                            command.status = InventoryCommandStatusDb.REQUIRES_RECONCILIATION
                            command.last_error_code = tx.error_code
                        await self._audit.log(
                            action="inventory.transaction.requires_reconciliation",
                            character_id=character_id,
                            transaction_id=tx.id,
                            correlation_id=corr,
                            operation=operation.value,
                            base_id=ref.base_id,
                            requested_quantity=quantity,
                            previous_quantity=previous_qty,
                            current_quantity=current_qty,
                            status="REQUIRES_RECONCILIATION",
                            error_code=tx.error_code,
                            error_message=tx.error_message,
                            reason=tx.reason,
                        )
                        await self._db.flush()
                        logger.info(
                            "inventory_reconciliation_required id=%s character=%s code=%s",
                            tx.id,
                            character_id,
                            tx.error_code,
                        )
                        inv_metrics.inc("inventory_reconciliations_total")
                        return InventoryTransactionResult(
                            transaction_id=tx.id,
                            status=InventoryTransactionStatus.REQUIRES_RECONCILIATION.value,
                            character_online=True,
                            previous_revision=prev_rev,
                            current_revision=revision,
                            previous_quantity=previous_qty,
                            current_quantity=current_qty,
                            base_id=ref.base_id,
                            error_code=tx.error_code,
                            error_message=tx.error_message,
                            correlation_id=corr,
                            command_id=command.id if command else None,
                            canonical_id=ref.canonical_id,
                            player_entries=player_entries,
                            container_entries=container_entries,
                        )
                else:
                    logger.info(
                        "inventory_projection_applied id=%s character=%s source=%s",
                        tx.id,
                        character_id,
                        proj_source,
                    )
            else:
                projected_online = False

            return InventoryTransactionResult(
                transaction_id=tx.id,
                status=InventoryTransactionStatus.APPLIED.value,
                character_online=bool(projected_online or (online and profile is not None)),
                previous_revision=prev_rev,
                current_revision=revision,
                previous_quantity=previous_qty,
                current_quantity=current_qty,
                base_id=ref.base_id,
                correlation_id=corr,
                command_id=command.id if command else None,
                command_status=command.status.value if command else None,
                canonical_id=ref.canonical_id,
                player_entries=player_entries,
                container_entries=container_entries,
            )
        except InventoryError as exc:
            tx.status = InventoryTransactionStatusDb.FAILED
            tx.error_code = exc.code
            tx.error_message = str(exc)
            if command:
                command.status = InventoryCommandStatusDb.FAILED
                command.last_error_code = exc.code
                command.last_error_message = str(exc)
            prev_on_fail = 0
            try:
                existing = await self._store.get_entry(character_id, ref)
                prev_on_fail = int(existing.quantity) if existing else 0
            except Exception:  # noqa: BLE001
                prev_on_fail = 0
            await self._audit.log(
                action="inventory.transaction.failed",
                character_id=character_id,
                transaction_id=tx.id,
                correlation_id=corr,
                operation=operation.value,
                base_id=ref.base_id,
                requested_quantity=quantity,
                previous_quantity=prev_on_fail,
                current_quantity=prev_on_fail,
                status="FAILED",
                error_code=exc.code,
                error_message=str(exc),
                reason=tx.reason,
            )
            await self._db.flush()
            inv_metrics.inc("inventory_transactions_failed_total")
            logger.info("inventory_transaction_failed id=%s code=%s", tx.id, exc.code)
            if container_take:
                logger.info(
                    "container_take_denied dungeon=%s item=%s code=%s",
                    container_take.get("dungeonId"),
                    ref.canonical_id,
                    exc.code,
                )
            return InventoryTransactionResult(
                transaction_id=tx.id,
                status=InventoryTransactionStatus.FAILED.value,
                character_online=False,
                base_id=ref.base_id,
                previous_quantity=prev_on_fail,
                current_quantity=prev_on_fail,
                error_code=exc.code,
                error_message=str(exc),
                correlation_id=corr,
                command_id=command.id if command else None,
                canonical_id=ref.canonical_id,
            )
        finally:
            if handle is not None:
                await self._lock.release(handle)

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

        if tx.status == InventoryTransactionStatusDb.APPLIED:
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
            proj = await self._runtime.apply_inventory_projection(
                int(profile.profile_id),
                await self._store.list_entries(cmd.character_id),
                metadata={
                    "transactionId": str(tx.id),
                    "characterId": str(cmd.character_id),
                    "commandId": str(cmd.id),
                    "source": (
                        "admin-grant"
                        if str(getattr(tx.transaction_type, "value", tx.transaction_type))
                        == InventoryTransactionType.ADMIN_GRANT.value
                        else (
                            "admin-remove"
                            if str(getattr(tx.transaction_type, "value", tx.transaction_type))
                            == InventoryTransactionType.ADMIN_REMOVE.value
                            else "inventory-transaction"
                        )
                    ),
                    "forceDirty": False,
                },
            )
            cmd.status = (
                InventoryCommandStatusDb.APPLIED
                if proj.success
                else InventoryCommandStatusDb.REQUIRES_RECONCILIATION
            )
            await self._db.flush()
            return InventoryTransactionResult(
                transaction_id=tx.id,
                status=tx.status.value if proj.success else "REQUIRES_RECONCILIATION",
                character_online=True,
                command_id=cmd.id,
            )

        meta = tx.metadata_json or {}
        return await self._commit_authoritative(
            tx=tx,
            character_id=cmd.character_id,
            ref=ref,
            quantity=quantity,
            operation=operation,
            actor=actor,
            corr=tx.correlation_id,
            container_take=meta.get("containerTake"),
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

    async def _persist_authoritative_snapshot(self, character_id: UUID) -> int:
        entries = await self._store.list_entries(character_id)
        revision = await self._latest_revision(character_id) + 1
        items_json = [
            {
                "baseId": int(e.base_id),
                "quantity": int(e.quantity),
                "pluginName": e.plugin_name,
                "editorId": e.editor_id,
                "canonicalId": e.canonical_item_id,
                "reservedQuantity": int(e.reserved_quantity or 0),
            }
            for e in entries
        ]
        self._db.add(
            InventorySnapshotRow(
                id=new_uuid7(),
                character_id=character_id,
                revision=revision,
                source=InventorySnapshotSourceDb.AUTHORITATIVE,
                items_json=items_json,
                metadata_json={"source": InventorySnapshotSource.AUTHORITATIVE.value},
                captured_at=utcnow(),
            )
        )
        return revision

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
