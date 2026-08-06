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
from app.services.admin_audit import AdminAuditService
from app.services.admin_elevation import AdminElevationService
from app.services.authorization import AuthorizationService
from app.services.game_administration import GameAdministrationService
from app.services.game_ticket import GameTicketService
from app.services.item_catalog import search_item_catalog
from app.services.punishment import PunishmentService
from app.services.role_service import RoleService
from app.database.redis import get_redis
from app.database.session import get_db
from sqlalchemy.ext.asyncio import AsyncSession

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
    _auth: AuthContext = Depends(
        require_permission(PermissionCodes.INVENTORY_READ, PermissionCodes.INVENTORY_ADJUST)
    ),
):
    return [ItemCatalogEntry(**row) for row in search_item_catalog(q, limit=limit)]


@router.post("/inventory/give", response_model=GiveItemResponse)
async def inventory_give(
    body: GiveItemRequest,
    auth: AuthContext = Depends(require_permission(PermissionCodes.INVENTORY_ADJUST)),
    authz: AuthorizationService = Depends(get_authorization_service),
    tickets: GameTicketService = Depends(get_game_ticket_service),
    audit: AdminAuditService = Depends(get_admin_audit_service),
    settings: Settings = Depends(get_settings_dep),
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
):
    character = await db.get(Character, body.characterId)
    if character is None:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404)

    # Give-item: permitir a própria conta; SUPERADMIN pode dar a qualquer um.
    # Demais roles precisam de hierarquia estrita (não administram iguais/superiores).
    if character.account_id != auth.account_id:
        actor_roles = await authz.get_active_roles(auth.account_id)
        is_superadmin = any(r.code == RoleCodes.SUPERADMIN for r in actor_roles)
        if not is_superadmin:
            await authz.require_can_manage(auth.account_id, character.account_id)

    profile = await db.scalar(
        select(EngineProfile).where(EngineProfile.character_id == character.id)
    )
    if profile is None:
        profile_id = await tickets.allocate_profile(character.id, settings.game_server_id)
    else:
        profile_id = int(profile.profile_id)

    command_id = str(new_uuid7())
    payload = {
        "id": command_id,
        "characterId": str(character.id),
        "accountId": str(character.account_id),
        "profileId": profile_id,
        "baseId": int(body.baseId),
        "count": int(body.count),
        "attempts": 0,
        "nextAt": 0,
        "createdBy": str(auth.account_id),
        "reason": body.reason,
    }
    await redis.rpush(GIVE_ITEM_QUEUE_KEY, json.dumps(payload))
    await audit.log(
        actor_account_id=auth.account_id,
        action_type="inventory.give",
        result="queued",
        target_account_id=character.account_id,
        target_character_id=character.id,
        required_permission=PermissionCodes.INVENTORY_ADJUST,
        reason=body.reason,
        metadata={"baseId": body.baseId, "count": body.count, "profileId": profile_id, "commandId": command_id},
    )
    await db.commit()
    return GiveItemResponse(
        queued=True,
        commandId=command_id,
        characterId=character.id,
        profileId=profile_id,
        baseId=body.baseId,
        count=body.count,
        note="Entrega quando o personagem estiver online no servidor (até ~10 min).",
    )


@router.get("/inventory/{account_id}")
async def inventory_read(
    account_id: UUID,
    _auth: AuthContext = Depends(require_permission(PermissionCodes.INVENTORY_READ)),
):
    return {"accountId": str(account_id), "items": [], "note": "Leitura de inventário persistente ainda não disponível."}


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
