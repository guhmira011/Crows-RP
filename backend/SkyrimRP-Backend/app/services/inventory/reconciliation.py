"""InventoryReconciliationService — inspeção e resolução segura de divergências."""

from __future__ import annotations

import hashlib
import json
import logging
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.inventory.protocol import GameInventoryAdapter
from app.adapters.inventory.skymp import is_character_online
from app.core.ids import new_uuid7
from app.core.security_utils import utcnow
from app.domain.inventory.enums import InventoryDivergenceKind, InventoryTransactionStatus
from app.domain.inventory.item_matching import coerce_base_id
from app.models import Character, EngineProfile
from app.models.inventory import (
    InventoryAuditLogRow,
    InventoryCommandRow,
    InventoryCommandStatusDb,
    InventorySnapshotRow,
    InventorySnapshotSourceDb,
    InventoryTransactionRow,
    InventoryTransactionStatusDb,
)
from app.services.inventory.audit import InventoryAuditService
from app.services.inventory.catalog import ItemCatalogService
from app.services.inventory.query import InventoryQueryService
from app.services.inventory.runtime import InventoryRuntimeAdapter
from app.services.inventory.store import AuthoritativeInventoryStore
from app.services.inventory.transactions import InventoryOperationActor
from app.services.inventory import metrics as inv_metrics

logger = logging.getLogger(__name__)


class ReconciliationResolution:
    MARK_TRANSACTION_APPLIED = "MARK_TRANSACTION_APPLIED"
    MARK_TRANSACTION_NOT_APPLIED = "MARK_TRANSACTION_NOT_APPLIED"
    ACCEPT_LIVE_AS_NEW_SNAPSHOT = "ACCEPT_LIVE_AS_NEW_SNAPSHOT"
    APPLY_AUTHORITATIVE_TO_RUNTIME = "APPLY_AUTHORITATIVE_TO_RUNTIME"
    IGNORE_DIVERGENCE = "IGNORE_DIVERGENCE"
    CANCEL_PENDING_COMMAND = "CANCEL_PENDING_COMMAND"

    ALL = frozenset(
        {
            MARK_TRANSACTION_APPLIED,
            MARK_TRANSACTION_NOT_APPLIED,
            ACCEPT_LIVE_AS_NEW_SNAPSHOT,
            APPLY_AUTHORITATIVE_TO_RUNTIME,
            IGNORE_DIVERGENCE,
            CANCEL_PENDING_COMMAND,
        }
    )


@dataclass(slots=True)
class DivergenceItem:
    base_id: int
    divergence_type: str
    snapshot_quantity: int | None = None
    live_quantity: int | None = None
    expected_quantity: int | None = None
    severity: str = "WARNING"
    plugin_name: str | None = None
    editor_id: str | None = None
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass(slots=True)
class InventoryReconciliationReport:
    reconciliation_id: UUID
    character_id: UUID
    status: str
    severity: str
    summary: dict[str, int]
    items: list[DivergenceItem]
    uncertain_transactions: list[dict[str, Any]] = field(default_factory=list)
    live_source: str | None = None
    snapshot_revision: int | None = None
    live_revision: int | None = None
    correlation_id: str | None = None


@dataclass(slots=True)
class InventoryReconciliationResult:
    reconciliation_id: UUID
    status: str
    resolution: str
    message: str


def aggregate_quantities(items: list[Any]) -> dict[int, dict[str, Any]]:
    """Soma stacks por baseId; agrega worn."""
    agg: dict[int, dict[str, Any]] = {}
    for item in items:
        if isinstance(item, dict):
            try:
                base_id = coerce_base_id(item.get("baseId") or item.get("base_id"))
            except ValueError:
                continue
            qty = int(item.get("quantity") or item.get("count") or 0)
            worn = bool(item.get("worn") or item.get("wornLeft"))
            health = item.get("health")
            ench = item.get("enchantmentId") or item.get("enchantment_id")
            name = item.get("displayName") or item.get("name")
        else:
            base_id = int(item.base_id)
            qty = int(getattr(item, "quantity", None) or getattr(item, "count", 0) or 0)
            worn = bool(getattr(item, "worn", False) or getattr(item, "worn_left", False))
            health = getattr(item, "health", None)
            ench = getattr(item, "enchantment_id", None)
            name = getattr(item, "display_name", None) or getattr(item, "name", None)
        bucket = agg.setdefault(
            base_id,
            {"quantity": 0, "worn": False, "instanceFlags": [], "unsupported": []},
        )
        bucket["quantity"] += qty
        bucket["worn"] = bucket["worn"] or worn
        if health is not None or ench is not None or name:
            bucket["unsupported"].append(
                {"health": health, "enchantmentId": ench, "name": name}
            )
    return agg


def inventory_canonical_hash(agg: dict[int, dict[str, Any]]) -> str:
    rows = []
    for base_id in sorted(agg.keys()):
        b = agg[base_id]
        rows.append(
            {
                "baseId": base_id,
                "quantity": int(b["quantity"]),
                "worn": bool(b["worn"]),
            }
        )
    raw = json.dumps(rows, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


class InventoryReconciliationService:
    def __init__(
        self,
        db: AsyncSession,
        redis: Any,
        adapter: GameInventoryAdapter,
        *,
        query: InventoryQueryService | None = None,
        catalog: ItemCatalogService | None = None,
        audit: InventoryAuditService | None = None,
    ) -> None:
        self._db = db
        self._redis = redis
        self._adapter = adapter
        self._catalog = catalog or ItemCatalogService(db)
        self._query = query or InventoryQueryService(db, redis, adapter, self._catalog)
        self._audit = audit or InventoryAuditService(db)
        self._store = AuthoritativeInventoryStore(db)
        self._runtime = InventoryRuntimeAdapter(adapter, redis)
        self._memory: dict[UUID, dict[str, Any]] = {}

    async def inspect_character(
        self,
        character_id: UUID,
        *,
        force_live_read: bool = True,
        actor: InventoryOperationActor,
        correlation_id: str | None = None,
    ) -> InventoryReconciliationReport:
        character = await self._db.get(Character, character_id)
        if character is None:
            raise LookupError("CHARACTER_NOT_FOUND")

        corr = correlation_id or str(new_uuid7())
        online = await is_character_online(self._redis, character_id)
        auth_entries = await self._store.list_entries(character_id)
        snapshot_items = [
            {
                "baseId": int(e.base_id),
                "quantity": int(e.quantity),
                "canonicalId": e.canonical_item_id,
            }
            for e in auth_entries
        ]
        snapshot_revision = len(auth_entries)

        profile = await self._db.scalar(select(EngineProfile).where(EngineProfile.character_id == character_id))
        live_items: list[Any] = []
        live_source = "AUTHORITATIVE"
        live_revision = None
        if force_live_read and online and profile is not None:
            try:
                live_snap = await self._runtime.read_runtime_inventory(int(profile.profile_id))
                live_items = live_snap.entries
                live_source = "LIVE"
            except Exception as exc:  # noqa: BLE001
                logger.warning("reconcile live read failed: %s", exc)
                live_source = "LIVE_READ_FAILED"

        divergences: list[DivergenceItem] = []

        snap_agg = aggregate_quantities(snapshot_items)
        live_agg = aggregate_quantities(live_items)

        all_ids = set(snap_agg) | set(live_agg)
        for base_id in sorted(all_ids):
            s_qty = int(snap_agg.get(base_id, {}).get("quantity", 0))
            l_qty = int(live_agg.get(base_id, {}).get("quantity", 0))
            if s_qty == 0 and l_qty > 0 and live_source == "LIVE":
                cat = await self._catalog.resolve(base_id)
                divergences.append(
                    DivergenceItem(
                        base_id=base_id,
                        divergence_type="UNREGISTERED_RUNTIME_ITEM" if cat.is_unknown else "EXTRA_ITEM",
                        snapshot_quantity=0,
                        live_quantity=l_qty,
                        severity="WARNING",
                    )
                )
            elif l_qty == 0 and s_qty > 0 and live_source == "LIVE":
                divergences.append(
                    DivergenceItem(
                        base_id=base_id,
                        divergence_type="MISSING_ITEM",
                        snapshot_quantity=s_qty,
                        live_quantity=0,
                        severity="WARNING",
                    )
                )
            elif s_qty != l_qty and live_source == "LIVE":
                divergences.append(
                    DivergenceItem(
                        base_id=base_id,
                        divergence_type="QUANTITY_MISMATCH",
                        snapshot_quantity=s_qty,
                        live_quantity=l_qty,
                        severity="WARNING",
                    )
                )
            # unsupported instance data
            for src_name, src in (("snapshot", snap_agg), ("live", live_agg)):
                unsupported = (src.get(base_id) or {}).get("unsupported") or []
                if unsupported and live_source == "LIVE":
                    divergences.append(
                        DivergenceItem(
                            base_id=base_id,
                            divergence_type="UNSUPPORTED_INSTANCE_DATA",
                            snapshot_quantity=s_qty,
                            live_quantity=l_qty,
                            severity="INFO",
                            metadata={"source": src_name, "fields": unsupported[:3]},
                        )
                    )
                    break

        uncertain: list[dict[str, Any]] = []
        txs = (
            await self._db.scalars(
                select(InventoryTransactionRow).where(
                    (
                        (InventoryTransactionRow.source_character_id == character_id)
                        | (InventoryTransactionRow.target_character_id == character_id)
                    ),
                    InventoryTransactionRow.status
                    == InventoryTransactionStatusDb.REQUIRES_RECONCILIATION,
                )
            )
        ).all()
        for tx in txs:
            classification = await self._classify_uncertain(tx, live_agg)
            uncertain.append(classification)
            divergences.append(
                DivergenceItem(
                    base_id=int((classification.get("baseId") or 0)),
                    divergence_type="WRITE_RESULT_UNKNOWN",
                    expected_quantity=classification.get("expectedAfter"),
                    live_quantity=classification.get("liveQuantity"),
                    snapshot_quantity=classification.get("beforeQuantity"),
                    severity="CRITICAL",
                    metadata=classification,
                )
            )

        # pending too long
        pending = (
            await self._db.scalars(
                select(InventoryCommandRow).where(
                    InventoryCommandRow.character_id == character_id,
                    InventoryCommandRow.status.in_(
                        [InventoryCommandStatusDb.PENDING, InventoryCommandStatusDb.QUEUED]
                    ),
                )
            )
        ).all()
        for cmd in pending:
            age = (utcnow() - (cmd.created_at or utcnow())).total_seconds() if cmd.created_at else 0
            if age > 3600:
                divergences.append(
                    DivergenceItem(
                        base_id=int((cmd.payload_json or {}).get("item", {}).get("baseId") or 0),
                        divergence_type="COMMAND_PENDING_TOO_LONG",
                        severity="WARNING",
                        metadata={"commandId": str(cmd.id), "ageSeconds": int(age)},
                    )
                )

        summary = {
            "missingItems": sum(1 for d in divergences if d.divergence_type == "MISSING_ITEM"),
            "extraItems": sum(
                1
                for d in divergences
                if d.divergence_type in {"EXTRA_ITEM", "UNREGISTERED_RUNTIME_ITEM"}
            ),
            "quantityMismatches": sum(1 for d in divergences if d.divergence_type == "QUANTITY_MISMATCH"),
            "uncertainTransactions": len(uncertain),
            "neverSynced": sum(1 for d in divergences if d.divergence_type == "SNAPSHOT_NEVER_SYNCED"),
            "unregisteredRuntimeItems": sum(
                1 for d in divergences if d.divergence_type == "UNREGISTERED_RUNTIME_ITEM"
            ),
        }
        if any(d.severity == "CRITICAL" for d in divergences):
            severity = "CRITICAL"
        elif any(d.severity == "WARNING" for d in divergences):
            severity = "WARNING"
        else:
            severity = "INFO"

        status = "OPEN" if divergences else "RESOLVED"
        rid = new_uuid7()
        report = InventoryReconciliationReport(
            reconciliation_id=rid,
            character_id=character_id,
            status=status,
            severity=severity,
            summary=summary,
            items=divergences,
            uncertain_transactions=uncertain,
            live_source=live_source,
            snapshot_revision=snapshot_revision,
            live_revision=live_revision,
            correlation_id=corr,
        )
        self._memory[rid] = {
            "report": report,
            "live_agg": live_agg,
            "snap_agg": snap_agg,
            "live_hash": inventory_canonical_hash(live_agg),
            "snap_hash": inventory_canonical_hash(snap_agg),
            "actor": actor,
            "resolved": False,
            "resolution": None,
            "live_items": live_items,
        }
        # Persist lightweight row if table exists
        try:
            from app.models.inventory import InventoryReconciliationRow

            self._db.add(
                InventoryReconciliationRow(
                    id=rid,
                    character_id=character_id,
                    status=status,
                    severity=severity,
                    live_revision=live_revision,
                    snapshot_revision=snapshot_revision,
                    live_inventory_hash=inventory_canonical_hash(live_agg),
                    snapshot_inventory_hash=inventory_canonical_hash(snap_agg),
                    triggered_by_type=actor.created_by_type.value,
                    triggered_by_id=actor.created_by_id,
                    correlation_id=corr,
                    metadata_json={
                        "summary": summary,
                        "items": [
                            {
                                "baseId": d.base_id,
                                "type": d.divergence_type,
                                "snapshotQty": d.snapshot_quantity,
                                "liveQty": d.live_quantity,
                                "expectedQty": d.expected_quantity,
                                "severity": d.severity,
                                "metadata": d.metadata,
                            }
                            for d in divergences
                        ],
                        "uncertain": uncertain,
                        "liveSource": live_source,
                    },
                )
            )
            await self._db.flush()
        except Exception:  # noqa: BLE001 — tabela pode não existir em testes antigos sem migration
            logger.debug("reconciliation persist skipped", exc_info=True)

        await self._audit.log(
            action="inventory.reconciliation.opened",
            character_id=character_id,
            correlation_id=corr,
            actor_account_id=actor.account_id,
            created_by_type=actor.created_by_type.value,
            created_by_id=actor.created_by_id,
            status=status,
            metadata={"reconciliationId": str(rid), "summary": summary, "severity": severity},
        )
        return report

    async def _classify_uncertain(
        self, tx: InventoryTransactionRow, live_agg: dict[int, dict[str, Any]]
    ) -> dict[str, Any]:
        meta = tx.metadata_json or {}
        item = meta.get("item") or {}
        try:
            base_id = coerce_base_id(item.get("baseId"))
        except ValueError:
            base_id = 0
        qty = int(meta.get("quantity") or 0)
        op = str(meta.get("operation") or "ADD")
        audit = await self._db.scalar(
            select(InventoryAuditLogRow)
            .where(
                InventoryAuditLogRow.transaction_id == tx.id,
                InventoryAuditLogRow.previous_quantity.is_not(None),
            )
            .order_by(InventoryAuditLogRow.created_at.desc())
            .limit(1)
        )
        before = audit.previous_quantity if audit and audit.previous_quantity is not None else None
        live_qty = int(live_agg.get(base_id, {}).get("quantity", 0))
        expected = None
        classification = "INCONCLUSIVE"
        if before is not None:
            if op == "ADD":
                expected = before + qty
            elif op == "REMOVE":
                expected = max(0, before - qty)
            if expected == live_qty:
                classification = "OPERATION_WAS_APPLIED"
            elif live_qty == before:
                classification = "OPERATION_WAS_NOT_APPLIED"
            else:
                classification = "STATE_CHANGED_AFTER_OPERATION"
        return {
            "transactionId": str(tx.id),
            "baseId": base_id,
            "operation": op,
            "requestedQuantity": qty,
            "beforeQuantity": before,
            "expectedAfter": expected,
            "liveQuantity": live_qty,
            "classification": classification,
        }

    async def get_report(self, reconciliation_id: UUID) -> InventoryReconciliationReport | None:
        mem = self._memory.get(reconciliation_id)
        if mem:
            return mem["report"]
        try:
            from app.models.inventory import InventoryReconciliationRow

            row = await self._db.get(InventoryReconciliationRow, reconciliation_id)
            if row is None:
                return None
            meta = row.metadata_json or {}
            items = [
                DivergenceItem(
                    base_id=int(i.get("baseId") or 0),
                    divergence_type=str(i.get("type")),
                    snapshot_quantity=i.get("snapshotQty"),
                    live_quantity=i.get("liveQty"),
                    expected_quantity=i.get("expectedQty"),
                    severity=str(i.get("severity") or "WARNING"),
                    metadata=dict(i.get("metadata") or {}),
                )
                for i in (meta.get("items") or [])
            ]
            return InventoryReconciliationReport(
                reconciliation_id=row.id,
                character_id=row.character_id,
                status=row.status,
                severity=row.severity,
                summary=dict(meta.get("summary") or {}),
                items=items,
                uncertain_transactions=list(meta.get("uncertain") or []),
                live_source=meta.get("liveSource"),
                snapshot_revision=row.snapshot_revision,
                live_revision=row.live_revision,
                correlation_id=row.correlation_id,
            )
        except Exception:  # noqa: BLE001
            return None

    async def resolve_divergence(
        self,
        reconciliation_id: UUID,
        *,
        resolution: str,
        actor: InventoryOperationActor,
        reason: str,
        idempotency_key: str,
        transaction_id: UUID | None = None,
        command_id: UUID | None = None,
    ) -> InventoryReconciliationResult:
        if not reason or len(reason.strip()) < 3:
            raise ValueError("REASON_REQUIRED")
        if resolution not in ReconciliationResolution.ALL:
            raise ValueError("INVALID_RESOLUTION")

        mem = self._memory.get(reconciliation_id)
        report = await self.get_report(reconciliation_id)
        if report is None:
            raise LookupError("RECONCILIATION_NOT_FOUND")

        # Idempotency via metadata key
        idem_key = f"recon:{reconciliation_id}:{idempotency_key}"
        if mem and mem.get("idempotency_key") == idem_key and mem.get("resolution"):
            return InventoryReconciliationResult(
                reconciliation_id=reconciliation_id,
                status=mem["report"].status,
                resolution=mem["resolution"],
                message="Replay idempotente",
            )

        message = "Resolvido"
        if resolution == ReconciliationResolution.ACCEPT_LIVE_AS_NEW_SNAPSHOT:
            live_items = (mem or {}).get("live_items") or []
            revision = (report.live_revision or report.snapshot_revision or 0) + 1
            items_json = []
            for it in live_items:
                if hasattr(it, "base_id"):
                    items_json.append(
                        {
                            "baseId": it.base_id,
                            "quantity": it.quantity,
                            "worn": it.worn,
                            "wornLeft": it.worn_left,
                            "displayName": it.display_name,
                            "metadata": it.metadata,
                        }
                    )
                elif isinstance(it, dict):
                    items_json.append(it)
            self._db.add(
                InventorySnapshotRow(
                    id=new_uuid7(),
                    character_id=report.character_id,
                    revision=revision,
                    source=InventorySnapshotSourceDb.SKYMP_LIVE,
                    items_json=items_json,
                    metadata_json={"acceptedFromReconciliation": str(reconciliation_id)},
                    captured_at=utcnow(),
                )
            )
            message = "Live aceito como novo snapshot"
            report.status = "RESOLVED"

        elif resolution == ReconciliationResolution.MARK_TRANSACTION_APPLIED:
            if transaction_id is None:
                raise ValueError("TRANSACTION_ID_REQUIRED")
            tx = await self._db.get(InventoryTransactionRow, transaction_id)
            if tx is None:
                raise LookupError("TRANSACTION_NOT_FOUND")
            tx.status = InventoryTransactionStatusDb.APPLIED
            tx.applied_at = utcnow()
            tx.error_code = None
            message = "Transação marcada como APPLIED"
            report.status = "RESOLVED"

        elif resolution == ReconciliationResolution.MARK_TRANSACTION_NOT_APPLIED:
            if transaction_id is None:
                raise ValueError("TRANSACTION_ID_REQUIRED")
            tx = await self._db.get(InventoryTransactionRow, transaction_id)
            if tx is None:
                raise LookupError("TRANSACTION_NOT_FOUND")
            tx.status = InventoryTransactionStatusDb.FAILED
            tx.error_code = "MARKED_NOT_APPLIED"
            tx.error_message = reason
            message = "Transação marcada como não aplicada"
            report.status = "RESOLVED"

        elif resolution == ReconciliationResolution.CANCEL_PENDING_COMMAND:
            if command_id is None:
                raise ValueError("COMMAND_ID_REQUIRED")
            from app.services.inventory.transactions import InventoryTransactionService

            # cancel via direct update with safety checks
            cmd = await self._db.get(InventoryCommandRow, command_id)
            if cmd is None or cmd.character_id != report.character_id:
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
                if tx:
                    tx.status = InventoryTransactionStatusDb.CANCELLED
            cmd.status = InventoryCommandStatusDb.CANCELLED
            message = "Comando pendente cancelado"
            report.status = "RESOLVED"

        elif resolution == ReconciliationResolution.APPLY_AUTHORITATIVE_TO_RUNTIME:
            await self.reconcile_inventory(report.character_id, actor=actor)
            message = "Projeção SkyMP corrigida a partir do inventário autoritativo"
            report.status = "RESOLVED"

        elif resolution == ReconciliationResolution.IGNORE_DIVERGENCE:
            report.status = "IGNORED"
            message = "Divergência ignorada"

        await self._audit.log(
            action="inventory.reconciliation.resolved",
            character_id=report.character_id,
            correlation_id=report.correlation_id,
            actor_account_id=actor.account_id,
            created_by_type=actor.created_by_type.value,
            created_by_id=actor.created_by_id,
            status=report.status,
            reason=reason,
            metadata={
                "reconciliationId": str(reconciliation_id),
                "resolution": resolution,
                "idempotencyKey": idempotency_key,
            },
        )

        try:
            from app.models.inventory import InventoryReconciliationRow

            row = await self._db.get(InventoryReconciliationRow, reconciliation_id)
            if row:
                row.status = report.status
                row.resolution = resolution
                row.resolution_reason = reason
                row.resolved_by = actor.created_by_id
                row.resolved_at = utcnow()
        except Exception:  # noqa: BLE001
            pass

        if mem is not None:
            mem["report"] = report
            mem["resolution"] = resolution
            mem["idempotency_key"] = idem_key
            mem["resolved"] = True

        await self._db.flush()
        return InventoryReconciliationResult(
            reconciliation_id=reconciliation_id,
            status=report.status,
            resolution=resolution,
            message=message,
        )

    async def reconcile_inventory(
        self,
        character_id: UUID,
        *,
        actor: InventoryOperationActor,
        correlation_id: str | None = None,
    ) -> InventoryReconciliationReport:
        """Backend wins: corrige a projeção SkyMP; nunca importa extras do runtime."""
        report = await self.inspect_character(
            character_id, force_live_read=True, actor=actor, correlation_id=correlation_id
        )
        unknown = [i for i in report.items if i.divergence_type in {"EXTRA_ITEM", "UNREGISTERED_RUNTIME_ITEM"}]
        if unknown:
            logger.info(
                "inventory_drift_detected character=%s extra=%s mismatches=%s",
                character_id,
                report.summary.get("extraItems"),
                report.summary.get("quantityMismatches"),
            )
            inv_metrics.inc("inventory_drift_total")
            for item in unknown:
                cat = await self._catalog.resolve(item.base_id)
                if cat.is_unknown:
                    logger.info(
                        "UNREGISTERED_RUNTIME_ITEM character=%s baseId=%s",
                        character_id,
                        item.base_id,
                    )
                    inv_metrics.inc("inventory_unknown_items_total")
                    await self._audit.log(
                        action="inventory.unregistered_runtime_item",
                        character_id=character_id,
                        base_id=item.base_id,
                        current_quantity=item.live_quantity,
                        status="REMOVED_FROM_PROJECTION",
                        metadata={"expected": item.snapshot_quantity, "runtime": item.live_quantity},
                    )

        # Presence: não gateia mais só por Redis. Sync tenta profileId → MpActor.
        # Se Redis diz offline mas o actor existe, ainda projetamos.
        from app.services.inventory.sync import InventorySyncService

        sync = InventorySyncService(
            self._db,
            self._redis,
            self._adapter,
            store=self._store,
            runtime=self._runtime,
        )
        sync_result = await sync.sync_character_inventory(
            character_id,
            metadata={
                "characterId": str(character_id),
                "reconciliationId": str(report.reconciliation_id),
                "source": "character-ready-reconcile",
            },
            mark_reconciliation_on_failure=False,
        )
        if sync_result.success and not sync_result.requires_reconciliation and not sync_result.offline:
            report.status = "RESOLVED"
            logger.info("inventory_reconciled character=%s", character_id)
            inv_metrics.inc("inventory_reconciliations_total")
        elif sync_result.offline:
            # Offline: autoridade no DB já está correta; runtime pendente no próximo ready.
            report.status = "RESOLVED"
            logger.info("inventory_reconcile_deferred_offline character=%s", character_id)
        else:
            report.status = "REQUIRES_RECONCILIATION"
            logger.info(
                "inventory_reconciliation_required character=%s code=%s",
                character_id,
                sync_result.error_code,
            )
        await self._audit.log(
            action="inventory.reconciliation.resolved",
            character_id=character_id,
            correlation_id=report.correlation_id,
            status=report.status,
            metadata={"resolution": "APPLY_AUTHORITATIVE_TO_RUNTIME"},
        )
        return report

