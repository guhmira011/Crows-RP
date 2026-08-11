"""Rotas admin do Progression Service."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    AuthContext,
    client_ip,
    get_authorization_service,
    get_experience_service,
    get_progression_service,
    require_permission,
)
from app.api.routes.progression import to_response
from app.core.errors import TARGET_NOT_FOUND, AppError
from app.core.security_utils import hash_ip
from app.database.session import get_db
from app.domain.permissions import PermissionCodes, RoleCodes
from app.domain.progression.enums import XpSource
from app.models import Character
from app.schemas.progression import (
    ProgressionResponse,
    SetLevelRequest,
    XpGrantRequest,
    XpHistoryItem,
    XpHistoryResponse,
    XpMutationResponse,
    XpRemoveRequest,
)
from app.services.authorization import AuthorizationService
from app.services.progression.experience_service import ExperienceService, XpMutationResult
from app.services.progression.progression_service import ProgressionService


async def _full_response(progression: ProgressionService, character_id) -> ProgressionResponse:
    snap, allocation = await progression.get_full(character_id, use_cache=False)
    return to_response(character_id, snap, allocation)

router = APIRouter(prefix="/api/v1/admin", tags=["admin-progression"])


async def _ensure_can_manage(
    auth: AuthContext, authz: AuthorizationService, character: Character
) -> None:
    if character.account_id == auth.account_id:
        return
    roles = await authz.get_active_roles(auth.account_id)
    if any(r.code == RoleCodes.SUPERADMIN for r in roles):
        return
    await authz.require_can_manage(auth.account_id, character.account_id)


def _mutation_response(result: XpMutationResult, allocation=None) -> XpMutationResponse:
    assert result.snapshot is not None
    return XpMutationResponse(
        characterId=result.character_id,
        transactionId=result.transaction_id,
        amount=result.amount,
        previousXp=result.previous_xp,
        newXp=result.new_xp,
        previousLevel=result.previous_level,
        newLevel=result.new_level,
        levelsGained=result.levels_gained,
        levelUp=result.level_up,
        levelDown=result.level_down,
        idempotentReplay=result.idempotent_replay,
        progression=to_response(result.character_id, result.snapshot, allocation),
        events=result.events,
    )


@router.get("/characters/{character_id}/progression", response_model=ProgressionResponse)
async def admin_get_progression(
    character_id: UUID,
    auth: AuthContext = Depends(require_permission(PermissionCodes.PROGRESSION_VIEW)),
    authz: AuthorizationService = Depends(get_authorization_service),
    progression: ProgressionService = Depends(get_progression_service),
    db: AsyncSession = Depends(get_db),
):
    character = await db.get(Character, character_id)
    if character is None:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404)
    await _ensure_can_manage(auth, authz, character)
    return await _full_response(progression, character_id)


@router.get("/characters/{character_id}/progression/history", response_model=XpHistoryResponse)
async def admin_progression_history(
    character_id: UUID,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    source: str | None = Query(default=None),
    auth: AuthContext = Depends(require_permission(PermissionCodes.PROGRESSION_HISTORY_VIEW)),
    authz: AuthorizationService = Depends(get_authorization_service),
    experience: ExperienceService = Depends(get_experience_service),
    db: AsyncSession = Depends(get_db),
):
    character = await db.get(Character, character_id)
    if character is None:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404)
    await _ensure_can_manage(auth, authz, character)
    rows = await experience.list_history(character_id, limit=limit, offset=offset, source=source)
    return XpHistoryResponse(
        characterId=character_id,
        limit=limit,
        offset=offset,
        items=[
            XpHistoryItem(
                id=r.id,
                characterId=r.character_id,
                amount=int(r.amount),
                source=r.source,
                sourceId=r.source_id,
                reason=r.reason,
                idempotencyKey=r.idempotency_key,
                previousXp=int(r.previous_xp),
                newXp=int(r.new_xp),
                previousLevel=int(r.previous_level),
                newLevel=int(r.new_level),
                metadata=r.metadata_json,
                createdAt=r.created_at,
            )
            for r in rows
        ],
    )


@router.post("/characters/{character_id}/xp", response_model=XpMutationResponse)
async def admin_grant_xp(
    character_id: UUID,
    body: XpGrantRequest,
    request: Request,
    auth: AuthContext = Depends(require_permission(PermissionCodes.PROGRESSION_XP_GRANT)),
    authz: AuthorizationService = Depends(get_authorization_service),
    experience: ExperienceService = Depends(get_experience_service),
    db: AsyncSession = Depends(get_db),
):
    character = await db.get(Character, character_id)
    if character is None:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404)
    await _ensure_can_manage(auth, authz, character)
    if body.amount <= 0:
        raise AppError("VALIDATION_ERROR", "amount deve ser positivo. Use o endpoint de remoção.", status_code=422)
    meta = dict(body.metadata or {})
    meta["admin_user_id"] = str(auth.account_id)
    meta["ip_hash"] = hash_ip(client_ip(request))
    result = await experience.add_xp(
        character_id,
        body.amount,
        XpSource.ADMIN,
        source_id=body.sourceId,
        reason=body.reason,
        idempotency_key=body.idempotencyKey,
        metadata=meta,
        actor_account_id=auth.account_id,
    )
    allocation = await experience.get_allocation(character_id)
    await db.commit()
    return _mutation_response(result, allocation)


@router.post("/characters/{character_id}/xp/remove", response_model=XpMutationResponse)
async def admin_remove_xp(
    character_id: UUID,
    body: XpRemoveRequest,
    request: Request,
    auth: AuthContext = Depends(require_permission(PermissionCodes.PROGRESSION_XP_REMOVE)),
    authz: AuthorizationService = Depends(get_authorization_service),
    experience: ExperienceService = Depends(get_experience_service),
    db: AsyncSession = Depends(get_db),
):
    character = await db.get(Character, character_id)
    if character is None:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404)
    await _ensure_can_manage(auth, authz, character)
    meta = dict(body.metadata or {})
    meta["admin_user_id"] = str(auth.account_id)
    meta["ip_hash"] = hash_ip(client_ip(request))
    result = await experience.remove_xp(
        character_id,
        body.amount,
        reason=body.reason,
        idempotency_key=body.idempotencyKey,
        metadata=meta,
        actor_account_id=auth.account_id,
    )
    allocation = await experience.get_allocation(character_id)
    await db.commit()
    return _mutation_response(result, allocation)


@router.post("/characters/{character_id}/level", response_model=XpMutationResponse)
async def admin_set_level(
    character_id: UUID,
    body: SetLevelRequest,
    request: Request,
    auth: AuthContext = Depends(require_permission(PermissionCodes.PROGRESSION_LEVEL_SET)),
    authz: AuthorizationService = Depends(get_authorization_service),
    experience: ExperienceService = Depends(get_experience_service),
    db: AsyncSession = Depends(get_db),
):
    character = await db.get(Character, character_id)
    if character is None:
        raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404)
    await _ensure_can_manage(auth, authz, character)
    result = await experience.set_level(
        character_id,
        body.level,
        reason=body.reason,
        idempotency_key=body.idempotencyKey,
        metadata={
            "admin_user_id": str(auth.account_id),
            "ip_hash": hash_ip(client_ip(request)),
        },
        actor_account_id=auth.account_id,
    )
    allocation = await experience.get_allocation(character_id)
    await db.commit()
    return _mutation_response(result, allocation)
