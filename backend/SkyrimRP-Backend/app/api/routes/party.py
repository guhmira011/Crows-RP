"""Rotas player do Party System."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import AuthContext, get_character_service, get_current_auth, get_party_service
from app.core.errors import AppError
from app.database.session import get_db
from app.domain.party.errors import (
    PARTY_INVITE_NOT_FOUND,
    PARTY_NOT_FOUND,
    PARTY_NOT_LEADER,
    PARTY_NOT_MEMBER,
    PartyError,
)
from app.schemas.party import PartyInviteRequest, PartySnapshotResponse
from app.services.character import CharacterService
from app.services.party import PartyService

router = APIRouter(prefix="/api/v1/characters", tags=["party"])


def _raise_party(exc: PartyError) -> None:
    status = 400
    if exc.code in {PARTY_NOT_FOUND, PARTY_INVITE_NOT_FOUND}:
        status = 404
    elif exc.code in {PARTY_NOT_LEADER, PARTY_NOT_MEMBER}:
        status = 403
    raise AppError(exc.code, exc.message, status_code=status) from exc


@router.get("/{character_id}/party", response_model=PartySnapshotResponse)
async def get_party(
    character_id: UUID,
    auth: AuthContext = Depends(get_current_auth),
    characters: CharacterService = Depends(get_character_service),
    service: PartyService = Depends(get_party_service),
):
    await characters.get_owned(auth.account_id, character_id)
    return await service.snapshot(character_id)


@router.post("/{character_id}/party/invite", response_model=PartySnapshotResponse)
async def invite_party(
    character_id: UUID,
    body: PartyInviteRequest,
    auth: AuthContext = Depends(get_current_auth),
    characters: CharacterService = Depends(get_character_service),
    service: PartyService = Depends(get_party_service),
    db: AsyncSession = Depends(get_db),
):
    await characters.get_owned(auth.account_id, character_id)
    if body.targetCharacterId is None:
        raise AppError("VALIDATION_ERROR", "targetCharacterId é obrigatório.", status_code=422)
    try:
        await service.invite(character_id, body.targetCharacterId, require_online=True)
    except PartyError as exc:
        _raise_party(exc)
    await db.commit()
    return await service.snapshot(character_id)


@router.post("/{character_id}/party/invites/{invite_id}/accept", response_model=PartySnapshotResponse)
async def accept_party_invite(
    character_id: UUID,
    invite_id: UUID,
    auth: AuthContext = Depends(get_current_auth),
    characters: CharacterService = Depends(get_character_service),
    service: PartyService = Depends(get_party_service),
    db: AsyncSession = Depends(get_db),
):
    await characters.get_owned(auth.account_id, character_id)
    try:
        result = await service.accept(invite_id, character_id)
    except PartyError as exc:
        _raise_party(exc)
    await db.commit()
    return result


@router.post("/{character_id}/party/invites/{invite_id}/decline", response_model=PartySnapshotResponse)
async def decline_party_invite(
    character_id: UUID,
    invite_id: UUID,
    auth: AuthContext = Depends(get_current_auth),
    characters: CharacterService = Depends(get_character_service),
    service: PartyService = Depends(get_party_service),
    db: AsyncSession = Depends(get_db),
):
    await characters.get_owned(auth.account_id, character_id)
    try:
        result = await service.decline(invite_id, character_id)
    except PartyError as exc:
        _raise_party(exc)
    await db.commit()
    return result


@router.post("/{character_id}/party/leave", response_model=PartySnapshotResponse)
async def leave_party(
    character_id: UUID,
    auth: AuthContext = Depends(get_current_auth),
    characters: CharacterService = Depends(get_character_service),
    service: PartyService = Depends(get_party_service),
    db: AsyncSession = Depends(get_db),
):
    await characters.get_owned(auth.account_id, character_id)
    try:
        result = await service.leave(character_id)
    except PartyError as exc:
        _raise_party(exc)
    await db.commit()
    return result


@router.post("/{character_id}/party/members/{target_id}/kick", response_model=PartySnapshotResponse)
async def kick_party_member(
    character_id: UUID,
    target_id: UUID,
    auth: AuthContext = Depends(get_current_auth),
    characters: CharacterService = Depends(get_character_service),
    service: PartyService = Depends(get_party_service),
    db: AsyncSession = Depends(get_db),
):
    await characters.get_owned(auth.account_id, character_id)
    try:
        result = await service.kick(character_id, target_id)
    except PartyError as exc:
        _raise_party(exc)
    await db.commit()
    return result


@router.post("/{character_id}/party/members/{target_id}/promote", response_model=PartySnapshotResponse)
async def promote_party_member(
    character_id: UUID,
    target_id: UUID,
    auth: AuthContext = Depends(get_current_auth),
    characters: CharacterService = Depends(get_character_service),
    service: PartyService = Depends(get_party_service),
    db: AsyncSession = Depends(get_db),
):
    await characters.get_owned(auth.account_id, character_id)
    try:
        result = await service.promote(character_id, target_id)
    except PartyError as exc:
        _raise_party(exc)
    await db.commit()
    return result


@router.delete("/{character_id}/party", response_model=PartySnapshotResponse)
async def disband_party(
    character_id: UUID,
    auth: AuthContext = Depends(get_current_auth),
    characters: CharacterService = Depends(get_character_service),
    service: PartyService = Depends(get_party_service),
    db: AsyncSession = Depends(get_db),
):
    await characters.get_owned(auth.account_id, character_id)
    try:
        result = await service.disband(character_id)
    except PartyError as exc:
        _raise_party(exc)
    await db.commit()
    return result
