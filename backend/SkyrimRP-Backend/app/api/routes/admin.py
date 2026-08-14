from __future__ import annotations

import json
from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request
from sqlalchemy import func, or_, select

from app.api.dependencies import (
    AuthContext,
    get_admin_audit_service,
    get_admin_elevation_service,
    get_admin_user_queries,
    get_authorization_service,
    get_current_auth,
    get_game_administration_service,
    get_game_ticket_service,
    get_inventory_query_service,
    get_inventory_transaction_service,
    get_item_catalog_service,
    get_punishment_service,
    get_role_service,
    get_settings_dep,
    require_permission,
)
from app.core.config import Settings
from app.core.errors import MODULE_UNAVAILABLE, TARGET_NOT_FOUND, VALIDATION_ERROR, AppError
from app.core.ids import new_uuid7
from app.domain.permissions import PermissionCodes, RoleCodes
from app.models import (
    Account,
    AccountRole,
    AdminAction,
    Character,
    CharacterStatus,
    EngineProfile,
    Permission,
    RefreshSession,
    Report,
    ReportStatus,
    Role,
)
from app.schemas.admin import (
    AccountRoleOut,
    AdminActionOut,
    AdminUserListItem,
    AssignRoleRequest,
    CharacterAdminOut,
    CreatePunishmentRequest,
    CreateReportRequest,
    ElevationRequest,
    ElevationResponse,
    GiveItemRequest,
    GiveItemResponse,
    ItemCatalogEntry,
    PaginatedAudit,
    PaginatedCharacters,
    PaginatedReports,
    PaginatedUsers,
    PermissionOut,
    PunishmentOut,
    ReportOut,
    RevokePunishmentRequest,
    RoleOut,
    SessionAdminOut,
    UpdateReportRequest,
)
from app.models.inventory import (
    InventoryCommandStatusDb,
    InventoryTransactionRow,
    InventoryTransactionStatusDb,
)
from app.schemas.inventory import (
    CancelCommandRequest,
    CharacterInventoryResponse,
    InventoryCapabilitiesOut,
    InventoryCommandListItemOut,
    InventoryCommandListResponse,
    InventoryCommandOut,
    InventoryItemOut,
    InventoryMutateRequest,
    InventoryMutateResultOut,
    InventoryMutationResponse,
    InventoryTransactionOut,
)
from app.services.admin_audit import AdminAuditService
from app.services.admin_elevation import AdminElevationService
from app.services.authorization import AuthorizationService
from app.services.game_administration import GameAdministrationService
from app.services.game_ticket import GameTicketService
from app.services.inventory.catalog import ItemCatalogService
from app.services.inventory.query import InventoryQueryService
from app.services.inventory.transactions import InventoryOperationActor, InventoryTransactionService
from app.domain.inventory.enums import CreatedByType
from app.core.security_utils import hash_ip
from app.services.punishment import PunishmentService
from app.services.role_service import RoleService
from app.database.redis import get_redis
from app.database.session import get_db
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.dependencies import client_ip

GIVE_ITEM_QUEUE_KEY = "admin:give_item:queue"

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])


def _mask_email(email: str, sensitive: bool) -> str | None:
    if sensitive:
        return email
    if "@" not in email:
        return "***"
    user, domain = email.split("@", 1)
    return (user[:1] + "***@" + domain) if user else "***@" + domain


@router.post("/elevation", response_model=ElevationResponse)
async def create_elevation(
    body: ElevationRequest,
    auth: AuthContext = Depends(get_current_auth),
    elevation: AdminElevationService = Depends(get_admin_elevation_service),
):
    result = await elevation.create(auth.account, body.password)
    return ElevationResponse(**result)


@router.get("/users", response_model=PaginatedUsers)
async def list_users(
    q: str | None = None,
    page: int = Query(1, ge=1),
    pageSize: int = Query(20, ge=1, le=100),
    auth: AuthContext = Depends(require_permission(PermissionCodes.USERS_SEARCH, PermissionCodes.USERS_READ)),
    authz: AuthorizationService = Depends(get_authorization_service),
    db: AsyncSession = Depends(get_db),
):
    from app.models import Punishment, PunishmentStatus

    sensitive = await authz.has_permission(auth.account_id, PermissionCodes.USERS_READ_SENSITIVE)
    stmt = select(Account)
    if q:
        like = f"%{q.strip().lower()}%"
        stmt = stmt.where(
            or_(func.lower(Account.username).like(like), func.lower(Account.email).like(like))
        )
    total = int(await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    rows = (
        await db.scalars(stmt.order_by(Account.created_at.desc()).offset((page - 1) * pageSize).limit(pageSize))
    ).all()
    items: list[AdminUserListItem] = []
    for acc in rows:
        roles = await authz.get_active_roles(acc.id)
        char_count = int(
            await db.scalar(select(func.count()).where(Character.account_id == acc.id)) or 0
        )
        pun = await db.scalar(
            select(Punishment)
            .where(
                Punishment.account_id == acc.id,
                Punishment.status == PunishmentStatus.ACTIVE,
            )
            .limit(1)
        )
        items.append(
            AdminUserListItem(
                id=acc.id,
                username=acc.username,
                email=_mask_email(acc.email, sensitive),
                status=acc.status.value,
                roles=[r.code for r in roles],
                lastLoginAt=acc.last_login_at,
                characterCount=char_count,
                activePunishment=pun.type.value if pun else None,
            )
        )
    return PaginatedUsers(items=items, page=page, pageSize=pageSize, total=total)


@router.get("/users/{account_id}", response_model=AdminUserListItem)
async def get_user(
    account_id: UUID,
    auth: AuthContext = Depends(require_permission(PermissionCodes.USERS_READ)),
    authz: AuthorizationService = Depends(get_authorization_service),
    db: AsyncSession = Depends(get_db),
):
    acc = await db.get(Account, account_id)
    if not acc:
        raise AppError(TARGET_NOT_FOUND, "Conta não encontrada.", status_code=404)
    sensitive = await authz.has_permission(auth.account_id, PermissionCodes.USERS_READ_SENSITIVE)
    roles = await authz.get_active_roles(acc.id)
    from app.models import Punishment, PunishmentStatus

    pun = await db.scalar(
        select(Punishment).where(
            Punishment.account_id == acc.id,
            Punishment.status == PunishmentStatus.ACTIVE,
        ).limit(1)
    )
    char_count = int(await db.scalar(select(func.count()).where(Character.account_id == acc.id)) or 0)
    return AdminUserListItem(
        id=acc.id,
        username=acc.username,
        email=_mask_email(acc.email, sensitive),
        status=acc.status.value,
        roles=[r.code for r in roles],
        lastLoginAt=acc.last_login_at,
        characterCount=char_count,
        activePunishment=pun.type.value if pun else None,
    )


@router.get("/characters", response_model=PaginatedCharacters)
async def list_characters(
    q: str | None = None,
    page: int = Query(1, ge=1),
    pageSize: int = Query(20, ge=1, le=100),
    _auth: AuthContext = Depends(require_permission(PermissionCodes.CHARACTERS_READ)),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Character, Account.username).join(Account, Account.id == Character.account_id)
    if q:
        like = f"%{q.strip().lower()}%"
        stmt = stmt.where(
            or_(func.lower(Character.name).like(like), func.lower(Account.username).like(like))
        )
    total = int(await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    rows = (
        await db.execute(
            stmt.order_by(Character.created_at.desc()).offset((page - 1) * pageSize).limit(pageSize)
        )
    ).all()
    items = [
        CharacterAdminOut(
            id=c.id,
            accountId=c.account_id,
            name=c.name,
            status=c.status.value,
            slotNumber=c.slot_number,
            lastPlayedAt=c.last_played_at,
            accountUsername=username,
        )
        for c, username in rows
    ]
    return PaginatedCharacters(items=items, page=page, pageSize=pageSize, total=total)


@router.get("/users/{account_id}/characters", response_model=list[CharacterAdminOut])
async def user_characters(
    account_id: UUID,
    _auth: AuthContext = Depends(require_permission(PermissionCodes.CHARACTERS_READ)),
    db: AsyncSession = Depends(get_db),
):
    acc = await db.get(Account, account_id)
    rows = (
        await db.scalars(select(Character).where(Character.account_id == account_id).order_by(Character.slot_number))
    ).all()
    return [
        CharacterAdminOut(
            id=c.id,
            accountId=c.account_id,
            name=c.name,
            status=c.status.value,
            slotNumber=c.slot_number,
            lastPlayedAt=c.last_played_at,
            accountUsername=acc.username if acc else None,
        )
        for c in rows
    ]


@router.get("/users/{account_id}/sessions", response_model=list[SessionAdminOut])
async def user_sessions(
    account_id: UUID,
    _auth: AuthContext = Depends(require_permission(PermissionCodes.SESSIONS_READ)),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.scalars(
            select(RefreshSession)
            .where(RefreshSession.account_id == account_id)
            .order_by(RefreshSession.created_at.desc())
            .limit(50)
        )
    ).all()
    acc = await db.get(Account, account_id)
    return [
        SessionAdminOut(
            id=s.id,
            status=s.status.value,
            createdAt=s.created_at,
            expiresAt=s.expires_at,
            lastSeenAt=s.last_seen_at,
            accountId=account_id,
            accountUsername=acc.username if acc else None,
        )
        for s in rows
    ]


@router.get("/users/{account_id}/punishments", response_model=list[PunishmentOut])
async def user_punishments(
    account_id: UUID,
    _auth: AuthContext = Depends(require_permission(PermissionCodes.PUNISHMENTS_READ)),
    punishments: PunishmentService = Depends(get_punishment_service),
):
    rows = await punishments.list_for_account(account_id)
    return [
        PunishmentOut(
            id=p.id,
            accountId=p.account_id,
            type=p.type.value,
            status=p.status.value,
            reason=p.reason,
            internalNote=p.internal_note,
            startsAt=p.starts_at,
            expiresAt=p.expires_at,
            createdAt=p.created_at,
        )
        for p in rows
    ]


@router.post("/users/{account_id}/punishments", response_model=PunishmentOut, status_code=201)
async def create_punishment(
    account_id: UUID,
    body: CreatePunishmentRequest,
    request: Request,
    auth: AuthContext = Depends(get_current_auth),
    punishments: PunishmentService = Depends(get_punishment_service),
    x_admin_elevation: str | None = Header(default=None, alias="X-Admin-Elevation"),
):
    p = await punishments.create(
        actor_id=auth.account_id,
        target_id=account_id,
        punishment_type=body.type,
        reason=body.reason,
        internal_note=body.internalNote,
        evidence_reference=body.evidenceReference,
        expires_at=body.expiresAt,
        character_id=body.characterId,
        elevation_token=x_admin_elevation,
        correlation_id=request.headers.get("x-correlation-id"),
    )
    return PunishmentOut(
        id=p.id,
        accountId=p.account_id,
        type=p.type.value,
        status=p.status.value,
        reason=p.reason,
        internalNote=p.internal_note,
        startsAt=p.starts_at,
        expiresAt=p.expires_at,
        createdAt=p.created_at,
    )


@router.post("/punishments/{punishment_id}/revoke", response_model=PunishmentOut)
async def revoke_punishment(
    punishment_id: UUID,
    body: RevokePunishmentRequest,
    request: Request,
    auth: AuthContext = Depends(get_current_auth),
    punishments: PunishmentService = Depends(get_punishment_service),
):
    p = await punishments.revoke(
        actor_id=auth.account_id,
        punishment_id=punishment_id,
        reason=body.reason,
        correlation_id=request.headers.get("x-correlation-id"),
    )
    return PunishmentOut(
        id=p.id,
        accountId=p.account_id,
        type=p.type.value,
        status=p.status.value,
        reason=p.reason,
        internalNote=p.internal_note,
        startsAt=p.starts_at,
        expiresAt=p.expires_at,
        createdAt=p.created_at,
    )


@router.post("/sessions/{session_id}/revoke", status_code=204)
async def revoke_session(
    session_id: UUID,
    auth: AuthContext = Depends(require_permission(PermissionCodes.SESSIONS_REVOKE)),
    game_admin: GameAdministrationService = Depends(get_game_administration_service),
    db: AsyncSession = Depends(get_db),
):
    ok = await game_admin.revoke_session(session_id)
    if not ok:
        raise AppError(TARGET_NOT_FOUND, "Sessão não encontrada.", status_code=404)
    await db.commit()


@router.post("/users/{account_id}/sessions/revoke-all", status_code=204)
async def revoke_all_sessions(
    account_id: UUID,
    auth: AuthContext = Depends(require_permission(PermissionCodes.SESSIONS_REVOKE)),
    authz: AuthorizationService = Depends(get_authorization_service),
    game_admin: GameAdministrationService = Depends(get_game_administration_service),
    db: AsyncSession = Depends(get_db),
):
    await authz.require_can_manage(auth.account_id, account_id)
    await game_admin.revoke_refresh_sessions(account_id)
    await game_admin.disconnect_account(account_id)
    await db.commit()


@router.get("/characters/{character_id}", response_model=CharacterAdminOut)
async def get_character(
    character_id: UUID,
    _auth: AuthContext = Depends(require_permission(PermissionCodes.CHARACTERS_READ)),
    db: AsyncSession = Depends(get_db),
):
    c = await db.get(Character, character_id)
    if not c:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404)
    acc = await db.get(Account, c.account_id)
    return CharacterAdminOut(
        id=c.id,
        accountId=c.account_id,
        name=c.name,
        status=c.status.value,
        slotNumber=c.slot_number,
        lastPlayedAt=c.last_played_at,
        accountUsername=acc.username if acc else None,
    )


@router.get("/characters/{character_id}/inventory", response_model=CharacterInventoryResponse)
async def get_character_inventory(
    character_id: UUID,
    q: str | None = Query(None, max_length=120),
    limit: int = Query(200, ge=1, le=500),
    offset: int = Query(0, ge=0),
    forceRefresh: bool = Query(False),
    auth: AuthContext = Depends(
        require_permission(
            PermissionCodes.INVENTORY_VIEW,
            PermissionCodes.INVENTORY_READ,
        )
    ),
    authz: AuthorizationService = Depends(get_authorization_service),
    service: InventoryQueryService = Depends(get_inventory_query_service),
    tx_service: InventoryTransactionService = Depends(get_inventory_transaction_service),
    db: AsyncSession = Depends(get_db),
):
    character = await db.get(Character, character_id)
    if character is None:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404)
    if character.account_id != auth.account_id:
        actor_roles = await authz.get_active_roles(auth.account_id)
        is_superadmin = any(r.code == RoleCodes.SUPERADMIN for r in actor_roles)
        if not is_superadmin:
            await authz.require_can_manage(auth.account_id, character.account_id)

    try:
        snapshot = await service.get_character_inventory(
            character_id, prefer_live=forceRefresh or True, q=q
        )
    except LookupError as exc:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404) from exc

    # forceRefresh=false offline: prefer_live still tries if online; ok
    if not forceRefresh:
        # Se offline, query service já usa cache; se online ainda lê live na Fase atual.
        pass

    caps = snapshot.metadata.get("capabilities") if snapshot.metadata else None
    all_items = [
        InventoryItemOut(
            baseId=item.base_id,
            quantity=item.quantity,
            displayName=item.display_name or f"Unknown Item — baseId 0x{item.base_id:08X}",
            pluginName=item.plugin_name,
            editorId=item.editor_id,
            instanceId=item.instance_id,
            worn=item.worn,
            wornLeft=item.worn_left,
            equipped=item.is_equipped,
            health=item.health,
            enchantmentId=item.enchantment_id,
            unknown=bool((item.metadata or {}).get("unknown")),
            formIdHex=f"{item.base_id:08X}",
            metadata=item.metadata or {},
        )
        for item in snapshot.items
    ]
    page = all_items[offset : offset + limit]
    pending = await tx_service.list_commands(character_id)
    pending_count = sum(
        1
        for c in pending
        if c.status.value in {"PENDING", "QUEUED"}
    )
    requires_recon = any(
        (
            await db.scalars(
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
    )
    never_synced = snapshot.source.value == "EMPTY"
    source_api = {
        "AUTHORITATIVE": "BACKEND",
        "SKYMP_LIVE": "LIVE",
        "CACHED_SNAPSHOT": "SNAPSHOT",
        "FAKE": "LIVE",
        "EMPTY": "NEVER_SYNCED",
    }.get(snapshot.source.value, snapshot.source.value)
    await db.commit()
    return CharacterInventoryResponse(
        characterId=character.id,
        characterName=character.name,
        accountId=character.account_id,
        profileId=snapshot.profile_id,
        online=snapshot.online,
        revision=snapshot.revision,
        source=snapshot.source.value,
        capturedAt=snapshot.captured_at,
        actorId=snapshot.actor_id,
        items=page,
        capabilities=InventoryCapabilitiesOut(**caps) if isinstance(caps, dict) else None,
        note=(snapshot.metadata or {}).get("note"),
        sourceApi=source_api,
        isStale=not snapshot.online and not never_synced,
        neverSynced=never_synced,
        totalEntries=len(all_items),
        pendingCommands=pending_count,
        requiresReconciliation=bool(requires_recon),
        limit=limit,
        offset=offset,
    )


async def _ensure_can_manage_character(
    auth: AuthContext,
    authz: AuthorizationService,
    character: Character,
) -> None:
    if character.account_id == auth.account_id:
        return
    actor_roles = await authz.get_active_roles(auth.account_id)
    if any(r.code == RoleCodes.SUPERADMIN for r in actor_roles):
        return
    await authz.require_can_manage(auth.account_id, character.account_id)


def _mutation_response(result) -> InventoryMutationResponse:
    note = None
    if result.status == "QUEUED":
        note = "Personagem offline — comando pendente será aplicado no próximo login."
    elif result.status == "APPLIED" and not result.character_online:
        note = "Personagem offline — inventário autoritativo persistido; projeção no próximo login."
    return InventoryMutationResponse(
        transactionId=result.transaction_id,
        status=result.status,
        characterOnline=result.character_online,
        previousRevision=result.previous_revision,
        currentRevision=result.current_revision,
        commandId=result.command_id,
        commandStatus=result.command_status,
        correlationId=result.correlation_id,
        idempotentReplay=result.idempotent_replay,
        errorCode=result.error_code,
        errorMessage=result.error_message,
        result=InventoryMutateResultOut(
            baseId=result.base_id,
            previousQuantity=result.previous_quantity,
            currentQuantity=result.current_quantity,
        ),
        note=note,
    )


@router.post(
    "/characters/{character_id}/inventory/items",
    response_model=InventoryMutationResponse,
)
async def admin_grant_inventory_item(
    character_id: UUID,
    body: InventoryMutateRequest,
    request: Request,
    auth: AuthContext = Depends(
        require_permission(PermissionCodes.INVENTORY_GRANT, PermissionCodes.INVENTORY_ADJUST)
    ),
    authz: AuthorizationService = Depends(get_authorization_service),
    service: InventoryTransactionService = Depends(get_inventory_transaction_service),
    db: AsyncSession = Depends(get_db),
):
    character = await db.get(Character, character_id)
    if character is None:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404)
    await _ensure_can_manage_character(auth, authz, character)
    actor_roles = await authz.get_active_roles(auth.account_id)
    can_admin_only = any(r.code == RoleCodes.SUPERADMIN for r in actor_roles)
    try:
        result = await service.grant_item(
            character_id=character_id,
            item=body.item.model_dump(),
            quantity=body.quantity,
            actor=InventoryOperationActor(
                created_by_type=CreatedByType.ADMIN,
                created_by_id=str(auth.account_id),
                account_id=auth.account_id,
                ip_hash=hash_ip(client_ip(request)),
                can_grant_admin_only=can_admin_only,
            ),
            reason=body.reason,
            idempotency_key=body.idempotencyKey,
        )
    except ValueError as exc:
        code = str(exc)
        raise AppError(VALIDATION_ERROR, code, status_code=400) from exc
    except PermissionError as exc:
        raise AppError("PERMISSION_DENIED", str(exc), status_code=403) from exc
    except LookupError as exc:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404) from exc
    await db.commit()
    return _mutation_response(result)


@router.delete(
    "/characters/{character_id}/inventory/items",
    response_model=InventoryMutationResponse,
)
async def admin_remove_inventory_item(
    character_id: UUID,
    body: InventoryMutateRequest,
    request: Request,
    auth: AuthContext = Depends(require_permission(PermissionCodes.INVENTORY_REMOVE)),
    authz: AuthorizationService = Depends(get_authorization_service),
    service: InventoryTransactionService = Depends(get_inventory_transaction_service),
    db: AsyncSession = Depends(get_db),
):
    character = await db.get(Character, character_id)
    if character is None:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404)
    await _ensure_can_manage_character(auth, authz, character)
    try:
        result = await service.remove_item(
            character_id=character_id,
            item=body.item.model_dump(),
            quantity=body.quantity,
            actor=InventoryOperationActor(
                created_by_type=CreatedByType.ADMIN,
                created_by_id=str(auth.account_id),
                account_id=auth.account_id,
                ip_hash=hash_ip(client_ip(request)),
            ),
            reason=body.reason,
            idempotency_key=body.idempotencyKey,
            allow_remove_equipped=False,
        )
    except ValueError as exc:
        raise AppError(VALIDATION_ERROR, str(exc), status_code=400) from exc
    except LookupError as exc:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404) from exc
    await db.commit()
    return _mutation_response(result)


@router.get(
    "/inventory/transactions/{transaction_id}",
    response_model=InventoryTransactionOut,
)
async def get_inventory_transaction(
    transaction_id: UUID,
    _auth: AuthContext = Depends(
        require_permission(PermissionCodes.INVENTORY_VIEW_AUDIT, PermissionCodes.AUDIT_READ)
    ),
    service: InventoryTransactionService = Depends(get_inventory_transaction_service),
):
    tx = await service.get_transaction(transaction_id)
    if tx is None:
        raise AppError(TARGET_NOT_FOUND, "Transação não encontrada.", status_code=404)
    return InventoryTransactionOut(
        id=tx.id,
        transactionType=tx.transaction_type.value,
        status=tx.status.value,
        sourceCharacterId=tx.source_character_id,
        targetCharacterId=tx.target_character_id,
        createdByType=tx.created_by_type,
        createdById=tx.created_by_id,
        idempotencyKey=tx.idempotency_key,
        correlationId=tx.correlation_id,
        reason=tx.reason,
        errorCode=tx.error_code,
        errorMessage=tx.error_message,
        metadata=tx.metadata_json,
        createdAt=tx.created_at,
        updatedAt=tx.updated_at,
        appliedAt=tx.applied_at,
    )


@router.get(
    "/characters/{character_id}/inventory/commands",
    response_model=InventoryCommandListResponse,
)
async def list_inventory_commands(
    character_id: UUID,
    status: str | None = None,
    operation: str | None = None,
    dateFrom: datetime | None = None,
    dateTo: datetime | None = None,
    auth: AuthContext = Depends(
        require_permission(PermissionCodes.INVENTORY_VIEW, PermissionCodes.INVENTORY_READ)
    ),
    authz: AuthorizationService = Depends(get_authorization_service),
    catalog: ItemCatalogService = Depends(get_item_catalog_service),
    service: InventoryTransactionService = Depends(get_inventory_transaction_service),
    db: AsyncSession = Depends(get_db),
):
    character = await db.get(Character, character_id)
    if character is None:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404)
    await _ensure_can_manage_character(auth, authz, character)
    cmds = await service.list_commands(
        character_id,
        status=status,
        operation=operation,
        date_from=dateFrom,
        date_to=dateTo,
    )
    items: list[InventoryCommandListItemOut] = []
    for c in cmds:
        payload = c.payload_json or {}
        item_ref = payload.get("item") if isinstance(payload.get("item"), dict) else {}
        base_id = int(item_ref.get("baseId") or payload.get("baseId") or 0)
        display = None
        if base_id:
            resolved = await catalog.resolve(base_id)
            display = resolved.display_name
        tx = await db.get(InventoryTransactionRow, c.transaction_id) if c.transaction_id else None
        can_cancel = c.status in {
            InventoryCommandStatusDb.PENDING,
            InventoryCommandStatusDb.QUEUED,
        } and (
            tx is None
            or tx.status
            in {
                InventoryTransactionStatusDb.QUEUED,
                InventoryTransactionStatusDb.PENDING,
                InventoryTransactionStatusDb.VALIDATING,
            }
        )
        items.append(
            InventoryCommandListItemOut(
                commandId=c.id,
                transactionId=c.transaction_id,
                operation=str(payload.get("operation") or (tx.transaction_type if tx else "UNKNOWN")),
                status=c.status.value,
                item={"baseId": base_id, "displayName": display or f"0x{base_id:08X}"},
                quantity=int(payload.get("quantity") or 0),
                attempts=c.attempts,
                maxAttempts=c.max_attempts,
                nextAttemptAt=c.next_attempt_at,
                lastErrorCode=c.last_error_code,
                createdAt=c.created_at,
                canCancel=can_cancel,
            )
        )
    return InventoryCommandListResponse(items=items)


@router.post(
    "/characters/{character_id}/inventory/commands/{command_id}/cancel",
    response_model=InventoryCommandOut,
)
async def cancel_inventory_command(
    character_id: UUID,
    body: CancelCommandRequest,
    command_id: UUID,
    auth: AuthContext = Depends(
        require_permission(
            PermissionCodes.INVENTORY_CANCEL_PENDING,
            PermissionCodes.INVENTORY_ADJUST,
        )
    ),
    authz: AuthorizationService = Depends(get_authorization_service),
    service: InventoryTransactionService = Depends(get_inventory_transaction_service),
    db: AsyncSession = Depends(get_db),
):
    character = await db.get(Character, character_id)
    if character is None:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404)
    await _ensure_can_manage_character(auth, authz, character)
    try:
        cmd = await service.cancel_command(
            character_id,
            command_id,
            reason=body.reason,
            actor=InventoryOperationActor(
                created_by_type=CreatedByType.ADMIN,
                created_by_id=str(auth.account_id),
                account_id=auth.account_id,
            ),
        )
    except LookupError as exc:
        raise AppError(TARGET_NOT_FOUND, "Comando não encontrado.", status_code=404) from exc
    except ValueError as exc:
        raise AppError(VALIDATION_ERROR, str(exc), status_code=409) from exc
    await db.commit()
    return InventoryCommandOut(
        id=cmd.id,
        characterId=cmd.character_id,
        transactionId=cmd.transaction_id,
        status=cmd.status.value,
        attempts=cmd.attempts,
        maxAttempts=cmd.max_attempts,
        nextAttemptAt=cmd.next_attempt_at,
        lastErrorCode=cmd.last_error_code,
        lastErrorMessage=cmd.last_error_message,
        payload=cmd.payload_json,
        createdAt=cmd.created_at,
        appliedAt=cmd.applied_at,
    )


@router.post("/characters/{character_id}/disable", status_code=204)
async def disable_character(
    character_id: UUID,
    auth: AuthContext = Depends(require_permission(PermissionCodes.CHARACTERS_DISABLE)),
    authz: AuthorizationService = Depends(get_authorization_service),
    db: AsyncSession = Depends(get_db),
):
    c = await db.get(Character, character_id)
    if not c:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404)
    await authz.require_can_manage(auth.account_id, c.account_id)
    c.status = CharacterStatus.archived
    await db.commit()


@router.post("/characters/{character_id}/restore", status_code=204)
async def restore_character(
    character_id: UUID,
    auth: AuthContext = Depends(require_permission(PermissionCodes.CHARACTERS_RESTORE)),
    authz: AuthorizationService = Depends(get_authorization_service),
    db: AsyncSession = Depends(get_db),
):
    c = await db.get(Character, character_id)
    if not c:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404)
    await authz.require_can_manage(auth.account_id, c.account_id)
    c.status = CharacterStatus.active
    await db.commit()


@router.post("/characters/{character_id}/reset-position", status_code=204)
async def reset_position(
    character_id: UUID,
    auth: AuthContext = Depends(require_permission(PermissionCodes.CHARACTERS_POSITION_RESET)),
    authz: AuthorizationService = Depends(get_authorization_service),
    db: AsyncSession = Depends(get_db),
):
    c = await db.get(Character, character_id)
    if not c:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404)
    await authz.require_can_manage(auth.account_id, c.account_id)
    c.last_position_x = None
    c.last_position_y = None
    c.last_position_z = None
    c.last_world_or_cell = None
    await db.commit()


@router.get("/roles", response_model=list[RoleOut])
async def list_roles(
    _auth: AuthContext = Depends(require_permission(PermissionCodes.ROLES_READ)),
    roles: RoleService = Depends(get_role_service),
):
    rows = await roles.list_roles()
    return [
        RoleOut(id=r.id, code=r.code, name=r.name, priority=r.priority, description=r.description)
        for r in rows
    ]


@router.get("/permissions", response_model=list[PermissionOut])
async def list_permissions(
    _auth: AuthContext = Depends(require_permission(PermissionCodes.PERMISSIONS_READ)),
    db: AsyncSession = Depends(get_db),
):
    rows = (await db.scalars(select(Permission).order_by(Permission.code))).all()
    return [PermissionOut(id=p.id, code=p.code, name=p.name, description=p.description) for p in rows]


@router.get("/users/{account_id}/roles", response_model=list[AccountRoleOut])
async def list_user_roles(
    account_id: UUID,
    _auth: AuthContext = Depends(require_permission(PermissionCodes.ROLES_READ)),
    roles: RoleService = Depends(get_role_service),
    db: AsyncSession = Depends(get_db),
):
    rows = await roles.list_account_roles(account_id)
    out: list[AccountRoleOut] = []
    for ar in rows:
        role = await db.get(Role, ar.role_id)
        out.append(
            AccountRoleOut(
                id=ar.id,
                roleId=ar.role_id,
                roleCode=role.code if role else "?",
                createdAt=ar.created_at,
                expiresAt=ar.expires_at,
                revokedAt=ar.revoked_at,
            )
        )
    return out


@router.post("/users/{account_id}/roles", response_model=AccountRoleOut, status_code=201)
async def assign_role(
    account_id: UUID,
    body: AssignRoleRequest,
    request: Request,
    auth: AuthContext = Depends(get_current_auth),
    roles: RoleService = Depends(get_role_service),
    elevation: AdminElevationService = Depends(get_admin_elevation_service),
    x_admin_elevation: str | None = Header(default=None, alias="X-Admin-Elevation"),
    db: AsyncSession = Depends(get_db),
):
    if body.roleCode == "SUPERADMIN":
        await elevation.require(auth.account_id, x_admin_elevation, scope="roles.assign", consume=True)
    ar = await roles.assign_role(
        actor_id=auth.account_id,
        target_id=account_id,
        role_code=body.roleCode,
        reason=body.reason,
        correlation_id=request.headers.get("x-correlation-id"),
    )
    role = await db.get(Role, ar.role_id)
    return AccountRoleOut(
        id=ar.id,
        roleId=ar.role_id,
        roleCode=role.code if role else body.roleCode,
        createdAt=ar.created_at,
        expiresAt=ar.expires_at,
        revokedAt=ar.revoked_at,
    )


@router.delete("/users/{account_id}/roles/{role_assignment_id}", status_code=204)
async def revoke_role(
    account_id: UUID,
    role_assignment_id: UUID,
    request: Request,
    auth: AuthContext = Depends(get_current_auth),
    roles: RoleService = Depends(get_role_service),
):
    await roles.revoke_role(
        actor_id=auth.account_id,
        target_id=account_id,
        role_id=role_assignment_id,
        reason=None,
        correlation_id=request.headers.get("x-correlation-id"),
    )


@router.get("/audit", response_model=PaginatedAudit)
async def list_audit(
    page: int = Query(1, ge=1),
    pageSize: int = Query(20, ge=1, le=100),
    actor: UUID | None = None,
    target: UUID | None = None,
    action_type: str | None = None,
    _auth: AuthContext = Depends(require_permission(PermissionCodes.AUDIT_READ)),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(AdminAction)
    if actor:
        stmt = stmt.where(AdminAction.actor_account_id == actor)
    if target:
        stmt = stmt.where(AdminAction.target_account_id == target)
    if action_type:
        stmt = stmt.where(AdminAction.action_type == action_type)
    total = int(await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    rows = (
        await db.scalars(
            stmt.order_by(AdminAction.created_at.desc()).offset((page - 1) * pageSize).limit(pageSize)
        )
    ).all()
    items = [
        AdminActionOut(
            id=a.id,
            actorAccountId=a.actor_account_id,
            targetAccountId=a.target_account_id,
            actionType=a.action_type,
            requiredPermission=a.required_permission,
            reason=a.reason,
            result=a.result,
            correlationId=a.correlation_id,
            createdAt=a.created_at,
        )
        for a in rows
    ]
    return PaginatedAudit(items=items, page=page, pageSize=pageSize, total=total)


@router.get("/reports", response_model=PaginatedReports)
async def list_reports(
    page: int = Query(1, ge=1),
    pageSize: int = Query(20, ge=1, le=100),
    status: str | None = None,
    _auth: AuthContext = Depends(require_permission(PermissionCodes.REPORTS_READ)),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Report)
    if status:
        stmt = stmt.where(Report.status == ReportStatus(status))
    total = int(await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    rows = (
        await db.scalars(
            stmt.order_by(Report.created_at.desc()).offset((page - 1) * pageSize).limit(pageSize)
        )
    ).all()
    items = [
        ReportOut(
            id=r.id,
            reporterAccountId=r.reporter_account_id,
            targetAccountId=r.target_account_id,
            status=r.status.value,
            reason=r.reason,
            details=r.details,
            createdAt=r.created_at,
            updatedAt=r.updated_at,
        )
        for r in rows
    ]
    return PaginatedReports(items=items, page=page, pageSize=pageSize, total=total)


@router.post("/reports", response_model=ReportOut, status_code=201)
async def create_report(
    body: CreateReportRequest,
    auth: AuthContext = Depends(require_permission(PermissionCodes.REPORTS_MANAGE, PermissionCodes.REPORTS_READ)),
    db: AsyncSession = Depends(get_db),
):
    report = Report(
        id=new_uuid7(),
        reporter_account_id=auth.account_id,
        target_account_id=body.targetAccountId,
        status=ReportStatus.OPEN,
        reason=body.reason.strip(),
        details=body.details,
    )
    db.add(report)
    await db.commit()
    await db.refresh(report)
    return ReportOut(
        id=report.id,
        reporterAccountId=report.reporter_account_id,
        targetAccountId=report.target_account_id,
        status=report.status.value,
        reason=report.reason,
        details=report.details,
        createdAt=report.created_at,
        updatedAt=report.updated_at,
    )


@router.patch("/reports/{report_id}", response_model=ReportOut)
async def update_report(
    report_id: UUID,
    body: UpdateReportRequest,
    _auth: AuthContext = Depends(require_permission(PermissionCodes.REPORTS_MANAGE)),
    db: AsyncSession = Depends(get_db),
):
    report = await db.get(Report, report_id)
    if not report:
        raise AppError(TARGET_NOT_FOUND, "Denúncia não encontrada.", status_code=404)
    try:
        report.status = ReportStatus(body.status)
    except ValueError as exc:
        raise AppError(TARGET_NOT_FOUND, "Status de denúncia inválido.", status_code=400) from exc
    if body.details is not None:
        report.details = body.details
    await db.commit()
    await db.refresh(report)
    return ReportOut(
        id=report.id,
        reporterAccountId=report.reporter_account_id,
        targetAccountId=report.target_account_id,
        status=report.status.value,
        reason=report.reason,
        details=report.details,
        createdAt=report.created_at,
        updatedAt=report.updated_at,
    )


@router.get("/inventory/catalog", response_model=list[ItemCatalogEntry])
async def inventory_catalog(
    q: str | None = Query(None, max_length=120),
    limit: int = Query(200, ge=1, le=500),
    plugin: str | None = Query(None, max_length=128),
    record_type: str | None = Query(None, alias="recordType", max_length=16),
    enabled: bool | None = Query(None),
    tradeable: bool | None = Query(None),
    _auth: AuthContext = Depends(
        require_permission(PermissionCodes.INVENTORY_READ, PermissionCodes.INVENTORY_ADJUST)
    ),
    catalog: ItemCatalogService = Depends(get_item_catalog_service),
):
    rows = catalog.search(
        q,
        limit=limit,
        plugin=plugin,
        record_type=record_type,
        enabled=enabled,
        tradeable=tradeable,
    )
    return [ItemCatalogEntry(**{k: v for k, v in row.items() if k in ItemCatalogEntry.model_fields}) for row in rows]


@router.get("/inventory/catalog/{canonical_id:path}", response_model=ItemCatalogEntry)
async def inventory_catalog_item(
    canonical_id: str,
    _auth: AuthContext = Depends(
        require_permission(PermissionCodes.INVENTORY_READ, PermissionCodes.INVENTORY_ADJUST)
    ),
):
    from app.services.item_catalog import get_item_by_canonical_id
    from fastapi import HTTPException

    row = get_item_by_canonical_id(canonical_id)
    if row is None:
        raise HTTPException(status_code=404, detail="item not found")
    return ItemCatalogEntry(**{k: v for k, v in row.items() if k in ItemCatalogEntry.model_fields})


@router.post("/inventory/give", response_model=GiveItemResponse)
async def inventory_give(
    body: GiveItemRequest,
    request: Request,
    auth: AuthContext = Depends(
        require_permission(
            PermissionCodes.INVENTORY_GRANT,
            PermissionCodes.INVENTORY_ADJUST,
        )
    ),
    authz: AuthorizationService = Depends(get_authorization_service),
    tickets: GameTicketService = Depends(get_game_ticket_service),
    audit: AdminAuditService = Depends(get_admin_audit_service),
    settings: Settings = Depends(get_settings_dep),
    service: InventoryTransactionService = Depends(get_inventory_transaction_service),
    db: AsyncSession = Depends(get_db),
):
    """DEPRECATED: wrapper do InventoryTransactionService. Preferir POST .../inventory/items."""
    character = await db.get(Character, body.characterId)
    if character is None:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404)

    if character.account_id != auth.account_id:
        actor_roles = await authz.get_active_roles(auth.account_id)
        is_superadmin = any(r.code == RoleCodes.SUPERADMIN for r in actor_roles)
        if not is_superadmin:
            await authz.require_can_manage(auth.account_id, character.account_id)

    profile = await db.scalar(select(EngineProfile).where(EngineProfile.character_id == character.id))
    if profile is None:
        profile_id = await tickets.allocate_profile(character.id, settings.game_server_id)
    else:
        profile_id = int(profile.profile_id)

    idem = f"legacy-give:{auth.account_id}:{character.id}:{body.baseId}:{body.count}:{new_uuid7()}"
    actor_roles = await authz.get_active_roles(auth.account_id)
    can_admin_only = any(r.code == RoleCodes.SUPERADMIN for r in actor_roles)
    result = await service.grant_item(
        character_id=character.id,
        item={"baseId": body.baseId},
        quantity=body.count,
        actor=InventoryOperationActor(
            created_by_type=CreatedByType.ADMIN,
            created_by_id=str(auth.account_id),
            account_id=auth.account_id,
            ip_hash=hash_ip(client_ip(request)),
            can_grant_admin_only=can_admin_only,
        ),
        reason=body.reason or "Entrega administrativa (endpoint legado /inventory/give)",
        idempotency_key=idem,
    )
    await audit.log(
        actor_account_id=auth.account_id,
        action_type="inventory.give",
        result=result.status.lower(),
        target_account_id=character.account_id,
        target_character_id=character.id,
        required_permission=PermissionCodes.INVENTORY_GRANT,
        reason=body.reason,
        metadata={
            "baseId": body.baseId,
            "count": body.count,
            "profileId": profile_id,
            "transactionId": str(result.transaction_id),
            "commandId": str(result.command_id) if result.command_id else None,
            "deprecated": True,
            "warning": "Use POST /api/v1/admin/characters/{id}/inventory/items",
        },
    )
    await db.commit()
    return GiveItemResponse(
        queued=result.status in {"QUEUED", "PENDING", "APPLYING"} or not result.character_online,
        commandId=str(result.command_id or result.transaction_id),
        characterId=character.id,
        profileId=profile_id,
        baseId=body.baseId,
        count=body.count,
        note=(
            "DEPRECATED: use POST /api/v1/admin/characters/{characterId}/inventory/items. "
            + (
                "Comando pendente — aplicado no próximo login."
                if result.status == "QUEUED"
                else f"Status={result.status}."
            )
        ),
    )


@router.get("/inventory/{account_id}")
async def inventory_read(
    account_id: UUID,
    auth: AuthContext = Depends(
        require_permission(PermissionCodes.INVENTORY_VIEW, PermissionCodes.INVENTORY_READ)
    ),
    db: AsyncSession = Depends(get_db),
):
    """Legado: preferir GET /characters/{characterId}/inventory."""
    characters = (
        await db.scalars(select(Character).where(Character.account_id == account_id).limit(20))
    ).all()
    return {
        "accountId": str(account_id),
        "items": [],
        "characters": [{"id": str(c.id), "name": c.name} for c in characters],
        "note": "Use GET /api/v1/admin/characters/{characterId}/inventory para leitura real.",
    }


@router.post("/inventory/{account_id}/adjust")
async def inventory_adjust(
    _auth: AuthContext = Depends(require_permission(PermissionCodes.INVENTORY_ADJUST)),
):
    raise AppError(
        MODULE_UNAVAILABLE,
        "Use POST /api/v1/admin/inventory/give para entregar itens a personagens online.",
        status_code=501,
    )


@router.get("/economy/{account_id}")
async def economy_read(
    account_id: UUID,
    _auth: AuthContext = Depends(require_permission(PermissionCodes.ECONOMY_READ)),
):
    return {"accountId": str(account_id), "balance": None, "note": "Módulo ainda sem dados de economia."}


@router.post("/economy/{account_id}/adjust")
async def economy_adjust(
    _auth: AuthContext = Depends(require_permission(PermissionCodes.ECONOMY_ADJUST)),
):
    raise AppError(MODULE_UNAVAILABLE, "Ajuste de economia indisponível nesta versão.", status_code=501)


@router.get("/servers")
async def servers_read(
    _auth: AuthContext = Depends(require_permission(PermissionCodes.SERVERS_READ)),
    db: AsyncSession = Depends(get_db),
):
    from app.models import ServerPolicy

    pol = await db.get(ServerPolicy, "maintenance")
    return {
        "maintenance": (pol.value_json if pol else {"enabled": False}),
    }


@router.post("/servers/maintenance")
async def set_maintenance(
    body: dict,
    auth: AuthContext = Depends(require_permission(PermissionCodes.SERVERS_MAINTENANCE)),
    elevation: AdminElevationService = Depends(get_admin_elevation_service),
    x_admin_elevation: str | None = Header(default=None, alias="X-Admin-Elevation"),
    db: AsyncSession = Depends(get_db),
):
    await elevation.require(auth.account_id, x_admin_elevation, scope="servers.maintenance", consume=True)
    from app.models import ServerPolicy

    pol = await db.get(ServerPolicy, "maintenance")
    if not pol:
        pol = ServerPolicy(key="maintenance", value_json={}, updated_by_account_id=auth.account_id)
        db.add(pol)
    pol.value_json = {"enabled": bool(body.get("enabled", False)), "message": body.get("message")}
    pol.updated_by_account_id = auth.account_id
    await db.commit()
    return pol.value_json
