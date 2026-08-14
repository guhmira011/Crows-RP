"""Rotas admin do Inventory Service — Fase 3 (busca, histórico, reconciliação)."""

from __future__ import annotations

import json
from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    AuthContext,
    client_ip,
    get_authorization_service,
    get_game_inventory_adapter,
    get_inventory_query_service,
    get_inventory_transaction_service,
    get_item_catalog_service,
    require_permission,
)
from app.adapters.inventory.protocol import GameInventoryAdapter
from app.adapters.inventory.skymp import is_character_online
from app.core.errors import TARGET_NOT_FOUND, VALIDATION_ERROR, AppError
from app.core.security_utils import hash_ip
from app.database.redis import get_redis
from app.database.session import get_db
from app.domain.inventory.enums import CreatedByType
from app.domain.permissions import PermissionCodes, RoleCodes
from app.models import Account, Character, EngineProfile
from app.models.inventory import (
    InventoryCommandRow,
    InventoryCommandStatusDb,
    InventoryReconciliationRow,
    InventoryTransactionRow,
    InventoryTransactionStatusDb,
)
from app.schemas.inventory import (
    CancelCommandRequest,
    CharacterInventoryResponse,
    InventoryAuditEventOut,
    InventoryAuditTimelineResponse,
    InventoryCapabilitiesOut,
    InventoryCommandListItemOut,
    InventoryCommandListResponse,
    InventoryCommandOut,
    InventoryHistoryItemOut,
    InventoryHistoryResponse,
    InventoryItemOut,
    InventorySearchCharacterOut,
    InventorySearchResponse,
    ReconcileInspectRequest,
    ReconcileResolveRequest,
    ReconciliationItemOut,
    ReconciliationReportOut,
)
from app.services.authorization import AuthorizationService
from app.services.inventory.catalog import ItemCatalogService
from app.services.inventory.history import InventoryHistoryService
from app.services.inventory.query import InventoryQueryService
from app.services.inventory.reconciliation import InventoryReconciliationService
from app.services.inventory.transactions import InventoryOperationActor, InventoryTransactionService

router = APIRouter(prefix="/api/v1/admin", tags=["admin-inventory"])


def _source_api(source: str) -> str:
    mapping = {
        "AUTHORITATIVE": "BACKEND",
        "SKYMP_LIVE": "LIVE",
        "CACHED_SNAPSHOT": "SNAPSHOT",
        "FAKE": "LIVE",
        "EMPTY": "NEVER_SYNCED",
    }
    return mapping.get(source, source)


async def _ensure_can_manage(
    auth: AuthContext, authz: AuthorizationService, character: Character
) -> None:
    if character.account_id == auth.account_id:
        return
    roles = await authz.get_active_roles(auth.account_id)
    if any(r.code == RoleCodes.SUPERADMIN for r in roles):
        return
    await authz.require_can_manage(auth.account_id, character.account_id)


@router.get("/characters/search", response_model=InventorySearchResponse)
async def search_characters_for_inventory(
    q: str = Query(..., min_length=1, max_length=120),
    limit: int = Query(20, ge=1, le=50),
    auth: AuthContext = Depends(
        require_permission(
            PermissionCodes.INVENTORY_VIEW,
            PermissionCodes.INVENTORY_READ,
            PermissionCodes.CHARACTERS_READ,
        )
    ),
    authz: AuthorizationService = Depends(get_authorization_service),
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
):
    needle = q.strip()
    stmt = select(Character, Account).join(Account, Account.id == Character.account_id)
    conditions = [
        func.lower(Character.name).like(f"%{needle.lower()}%"),
        func.lower(Account.username).like(f"%{needle.lower()}%"),
    ]
    try:
        uid = UUID(needle)
        conditions.append(Character.id == uid)
        conditions.append(Account.id == uid)
    except ValueError:
        pass
    if needle.isdigit():
        conditions.append(
            Character.id.in_(
                select(EngineProfile.character_id).where(EngineProfile.profile_id == int(needle))
            )
        )
    # email only with sensitive permission
    perms = await authz.get_effective_permissions(auth.account_id)
    if PermissionCodes.USERS_READ_SENSITIVE in perms:
        conditions.append(func.lower(Account.email).like(f"%{needle.lower()}%"))

    stmt = stmt.where(or_(*conditions)).order_by(Character.name.asc()).limit(limit)
    rows = (await db.execute(stmt)).all()
    items: list[InventorySearchCharacterOut] = []
    for character, account in rows:
        profile = await db.scalar(
            select(EngineProfile).where(EngineProfile.character_id == character.id)
        )
        online = await is_character_online(redis, character.id)
        actor_id = None
        if online:
            raw = await redis.get(f"presence:character:{character.id}")
            if raw:
                try:
                    text = raw.decode() if isinstance(raw, bytes) else str(raw)
                    data = json.loads(text)
                    if isinstance(data, dict) and data.get("actorId") is not None:
                        actor_id = int(data["actorId"])
                except (TypeError, ValueError, json.JSONDecodeError):
                    pass
        items.append(
            InventorySearchCharacterOut(
                characterId=character.id,
                characterName=character.name,
                accountId=account.id,
                accountName=account.username,
                profileId=int(profile.profile_id) if profile else None,
                online=online,
                actorId=actor_id,
                lastSeenAt=character.last_played_at,
            )
        )
    return InventorySearchResponse(items=items)


@router.get("/characters/{character_id}/inventory/history", response_model=InventoryHistoryResponse)
async def inventory_history(
    character_id: UUID,
    operation: str | None = None,
    status: str | None = None,
    createdBy: str | None = None,
    dateFrom: datetime | None = None,
    dateTo: datetime | None = None,
    itemBaseId: int | None = None,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    auth: AuthContext = Depends(
        require_permission(PermissionCodes.INVENTORY_VIEW, PermissionCodes.INVENTORY_READ)
    ),
    authz: AuthorizationService = Depends(get_authorization_service),
    catalog: ItemCatalogService = Depends(get_item_catalog_service),
    db: AsyncSession = Depends(get_db),
):
    character = await db.get(Character, character_id)
    if character is None:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404)
    await _ensure_can_manage(auth, authz, character)
    svc = InventoryHistoryService(db, catalog)
    rows, total = await svc.list_history(
        character_id,
        operation=operation,
        status=status,
        created_by=createdBy,
        date_from=dateFrom,
        date_to=dateTo,
        item_base_id=itemBaseId,
        limit=limit,
        offset=offset,
    )
    return InventoryHistoryResponse(
        items=[InventoryHistoryItemOut(**r) for r in rows],
        total=total,
    )


@router.get(
    "/inventory/transactions/{transaction_id}/audit",
    response_model=InventoryAuditTimelineResponse,
)
async def inventory_transaction_audit(
    transaction_id: UUID,
    _auth: AuthContext = Depends(
        require_permission(PermissionCodes.INVENTORY_VIEW_AUDIT, PermissionCodes.AUDIT_READ)
    ),
    catalog: ItemCatalogService = Depends(get_item_catalog_service),
    db: AsyncSession = Depends(get_db),
):
    tx = await db.get(InventoryTransactionRow, transaction_id)
    if tx is None:
        raise AppError(TARGET_NOT_FOUND, "Transação não encontrada.", status_code=404)
    events = await InventoryHistoryService(db, catalog).audit_timeline(transaction_id)
    return InventoryAuditTimelineResponse(
        transactionId=transaction_id,
        events=[InventoryAuditEventOut(**e) for e in events],
    )


@router.post("/characters/{character_id}/inventory/reconcile", response_model=ReconciliationReportOut)
async def reconcile_inventory(
    character_id: UUID,
    body: ReconcileInspectRequest,
    request: Request,
    auth: AuthContext = Depends(require_permission(PermissionCodes.INVENTORY_RECONCILE)),
    authz: AuthorizationService = Depends(get_authorization_service),
    adapter: GameInventoryAdapter = Depends(get_game_inventory_adapter),
    catalog: ItemCatalogService = Depends(get_item_catalog_service),
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
):
    character = await db.get(Character, character_id)
    if character is None:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404)
    await _ensure_can_manage(auth, authz, character)
    svc = InventoryReconciliationService(db, redis, adapter, catalog=catalog)
    report = await svc.inspect_character(
        character_id,
        force_live_read=body.forceLiveRead,
        actor=InventoryOperationActor(
            created_by_type=CreatedByType.ADMIN,
            created_by_id=str(auth.account_id),
            account_id=auth.account_id,
            ip_hash=hash_ip(client_ip(request)),
        ),
    )
    await db.commit()
    from app.services.inventory import metrics as inv_metrics

    inv_metrics.inc("inventory_reconciliations_total")
    if report.status == "OPEN":
        inv_metrics.inc("inventory_reconciliation_open_total")
    return ReconciliationReportOut(
        reconciliationId=report.reconciliation_id,
        status=report.status,
        severity=report.severity,
        summary=report.summary,
        items=[
            ReconciliationItemOut(
                baseId=i.base_id,
                divergenceType=i.divergence_type,
                snapshotQuantity=i.snapshot_quantity,
                liveQuantity=i.live_quantity,
                expectedQuantity=i.expected_quantity,
                severity=i.severity,
                metadata=i.metadata,
            )
            for i in report.items
        ],
        uncertainTransactions=report.uncertain_transactions,
        liveSource=report.live_source,
        snapshotRevision=report.snapshot_revision,
        liveRevision=report.live_revision,
        correlationId=report.correlation_id,
    )


@router.get(
    "/characters/{character_id}/inventory/reconciliations",
    response_model=list[ReconciliationReportOut],
)
async def list_reconciliations(
    character_id: UUID,
    auth: AuthContext = Depends(
        require_permission(PermissionCodes.INVENTORY_RECONCILE, PermissionCodes.INVENTORY_VIEW_AUDIT)
    ),
    authz: AuthorizationService = Depends(get_authorization_service),
    db: AsyncSession = Depends(get_db),
):
    character = await db.get(Character, character_id)
    if character is None:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404)
    await _ensure_can_manage(auth, authz, character)
    rows = (
        await db.scalars(
            select(InventoryReconciliationRow)
            .where(InventoryReconciliationRow.character_id == character_id)
            .order_by(InventoryReconciliationRow.created_at.desc())
            .limit(50)
        )
    ).all()
    out: list[ReconciliationReportOut] = []
    for row in rows:
        meta = row.metadata_json or {}
        out.append(
            ReconciliationReportOut(
                reconciliationId=row.id,
                status=row.status,
                severity=row.severity,
                summary=dict(meta.get("summary") or {}),
                items=[
                    ReconciliationItemOut(
                        baseId=int(i.get("baseId") or 0),
                        divergenceType=str(i.get("type")),
                        snapshotQuantity=i.get("snapshotQty"),
                        liveQuantity=i.get("liveQty"),
                        expectedQuantity=i.get("expectedQty"),
                        severity=str(i.get("severity") or "WARNING"),
                        metadata=dict(i.get("metadata") or {}),
                    )
                    for i in (meta.get("items") or [])
                ],
                uncertainTransactions=list(meta.get("uncertain") or []),
                liveSource=meta.get("liveSource"),
                snapshotRevision=row.snapshot_revision,
                liveRevision=row.live_revision,
                correlationId=row.correlation_id,
            )
        )
    return out


@router.get(
    "/inventory/reconciliations/{reconciliation_id}",
    response_model=ReconciliationReportOut,
)
async def get_reconciliation(
    reconciliation_id: UUID,
    _auth: AuthContext = Depends(
        require_permission(PermissionCodes.INVENTORY_RECONCILE, PermissionCodes.INVENTORY_VIEW_AUDIT)
    ),
    adapter: GameInventoryAdapter = Depends(get_game_inventory_adapter),
    catalog: ItemCatalogService = Depends(get_item_catalog_service),
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
):
    svc = InventoryReconciliationService(db, redis, adapter, catalog=catalog)
    report = await svc.get_report(reconciliation_id)
    if report is None:
        raise AppError(TARGET_NOT_FOUND, "Reconciliação não encontrada.", status_code=404)
    return ReconciliationReportOut(
        reconciliationId=report.reconciliation_id,
        status=report.status,
        severity=report.severity,
        summary=report.summary,
        items=[
            ReconciliationItemOut(
                baseId=i.base_id,
                divergenceType=i.divergence_type,
                snapshotQuantity=i.snapshot_quantity,
                liveQuantity=i.live_quantity,
                expectedQuantity=i.expected_quantity,
                severity=i.severity,
                metadata=i.metadata,
            )
            for i in report.items
        ],
        uncertainTransactions=report.uncertain_transactions,
        liveSource=report.live_source,
        snapshotRevision=report.snapshot_revision,
        liveRevision=report.live_revision,
        correlationId=report.correlation_id,
    )


@router.post(
    "/inventory/reconciliations/{reconciliation_id}/resolve",
    response_model=dict,
)
async def resolve_reconciliation(
    reconciliation_id: UUID,
    body: ReconcileResolveRequest,
    request: Request,
    auth: AuthContext = Depends(require_permission(PermissionCodes.INVENTORY_RECONCILE)),
    adapter: GameInventoryAdapter = Depends(get_game_inventory_adapter),
    catalog: ItemCatalogService = Depends(get_item_catalog_service),
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
):
    svc = InventoryReconciliationService(db, redis, adapter, catalog=catalog)
    try:
        result = await svc.resolve_divergence(
            reconciliation_id,
            resolution=body.resolution,
            actor=InventoryOperationActor(
                created_by_type=CreatedByType.ADMIN,
                created_by_id=str(auth.account_id),
                account_id=auth.account_id,
                ip_hash=hash_ip(client_ip(request)),
            ),
            reason=body.reason,
            idempotency_key=body.idempotencyKey,
            transaction_id=body.transactionId,
            command_id=body.commandId,
        )
    except LookupError as exc:
        raise AppError(TARGET_NOT_FOUND, str(exc), status_code=404) from exc
    except ValueError as exc:
        raise AppError(VALIDATION_ERROR, str(exc), status_code=400) from exc
    await db.commit()
    return {
        "reconciliationId": str(result.reconciliation_id),
        "status": result.status,
        "resolution": result.resolution,
        "message": result.message,
    }
