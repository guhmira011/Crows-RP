from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Request

from app.api.dependencies import AuthContext, client_ip, get_character_service, get_current_auth
from app.core.security_utils import hash_ip
from app.schemas import CharacterCreateRequest, CharacterSummary
from app.services.character import CharacterService

router = APIRouter(prefix="/api/v1/characters", tags=["characters"])


def to_summary(c) -> CharacterSummary:
    return CharacterSummary(
        id=c.id,
        slotNumber=c.slot_number,
        name=c.name,
        status=c.status.value,
        lastPlayedAt=c.last_played_at,
    )


@router.get("", response_model=list[CharacterSummary])
async def list_characters(
    auth: AuthContext = Depends(get_current_auth),
    service: CharacterService = Depends(get_character_service),
):
    chars = await service.list_for_account(auth.account_id)
    return [to_summary(c) for c in chars]


@router.post("", response_model=CharacterSummary, status_code=201)
async def create_character(
    body: CharacterCreateRequest,
    request: Request,
    auth: AuthContext = Depends(get_current_auth),
    service: CharacterService = Depends(get_character_service),
):
    character = await service.create(
        auth.account_id,
        body.name,
        body.slotNumber,
        hash_ip(client_ip(request)),
    )
    return to_summary(character)


@router.get("/{character_id}", response_model=CharacterSummary)
async def get_character(
    character_id: UUID,
    auth: AuthContext = Depends(get_current_auth),
    service: CharacterService = Depends(get_character_service),
):
    character = await service.get_owned(auth.account_id, character_id)
    return to_summary(character)


@router.post("/{character_id}/select", response_model=CharacterSummary)
async def select_character(
    character_id: UUID,
    request: Request,
    auth: AuthContext = Depends(get_current_auth),
    service: CharacterService = Depends(get_character_service),
):
    character = await service.select(
        auth.account_id,
        character_id,
        auth.session,
        hash_ip(client_ip(request)),
    )
    return to_summary(character)


@router.delete("/{character_id}", status_code=204)
async def delete_character(
    character_id: UUID,
    request: Request,
    auth: AuthContext = Depends(get_current_auth),
    service: CharacterService = Depends(get_character_service),
):
    await service.archive(auth.account_id, character_id, hash_ip(client_ip(request)))
