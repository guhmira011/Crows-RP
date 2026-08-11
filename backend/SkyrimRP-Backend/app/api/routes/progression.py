"""Rotas de progressão do jogador (consulta + alocação própria)."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    AuthContext,
    get_allocation_service,
    get_current_auth,
    get_character_service,
    get_progression_service,
)
from app.database.session import get_db
from app.domain.progression.allocation import (
    ALLOCATABLE_SKILLS,
    VITAL_BONUS_AMOUNT,
    AllocationState,
)
from app.domain.progression.rules import ProgressionSnapshot
from app.schemas.progression import (
    AllocateSkillsRequest,
    AllocateVitalRequest,
    AllocationMutationResponse,
    AllocationResponse,
    ProgressionResponse,
)
from app.services.character import CharacterService
from app.services.progression.allocation_service import AllocationMutationResult, AllocationService
from app.services.progression.progression_service import ProgressionService

router = APIRouter(prefix="/api/v1/characters", tags=["progression"])


def allocation_to_response(state: AllocationState) -> AllocationResponse:
    return AllocationResponse(
        unspentSkillPoints=state.unspent_skill_points,
        unspentPerkPoints=state.unspent_perk_points,
        unspentVitalChoices=state.unspent_vital_choices,
        healthBonus=state.health_bonus,
        magickaBonus=state.magicka_bonus,
        staminaBonus=state.stamina_bonus,
        skills=dict(state.skills),
        perkPointsApplied=state.perk_points_applied,
        allocatableSkills=sorted(ALLOCATABLE_SKILLS),
        vitalBonusAmount=VITAL_BONUS_AMOUNT,
    )


def to_response(
    character_id: UUID,
    snap: ProgressionSnapshot,
    allocation: AllocationState | None = None,
) -> ProgressionResponse:
    return ProgressionResponse(
        characterId=character_id,
        level=snap.level,
        xp=snap.xp,
        currentLevelXp=snap.current_level_xp,
        nextLevelXp=snap.next_level_xp,
        xpIntoLevel=snap.xp_into_level,
        xpRequiredForNext=snap.xp_required_for_next,
        maxLevel=snap.max_level,
        isMaxLevel=snap.is_max_level,
        allocation=allocation_to_response(allocation) if allocation is not None else None,
    )


def _allocation_mutation_response(
    character_id: UUID,
    snap: ProgressionSnapshot,
    result: AllocationMutationResult,
) -> AllocationMutationResponse:
    return AllocationMutationResponse(
        characterId=character_id,
        event=result.event,
        spent=result.spent,
        vital=result.vital,
        allocation=allocation_to_response(result.allocation),
        progression=to_response(character_id, snap, result.allocation),
    )


@router.get("/{character_id}/progression", response_model=ProgressionResponse)
async def get_own_progression(
    character_id: UUID,
    auth: AuthContext = Depends(get_current_auth),
    characters: CharacterService = Depends(get_character_service),
    progression: ProgressionService = Depends(get_progression_service),
):
    await characters.get_owned(auth.account_id, character_id)
    snap, allocation = await progression.get_full(character_id, use_cache=False)
    return to_response(character_id, snap, allocation)


@router.post(
    "/{character_id}/progression/allocate/skills",
    response_model=AllocationMutationResponse,
)
async def allocate_own_skills(
    character_id: UUID,
    body: AllocateSkillsRequest,
    auth: AuthContext = Depends(get_current_auth),
    characters: CharacterService = Depends(get_character_service),
    allocation: AllocationService = Depends(get_allocation_service),
    progression: ProgressionService = Depends(get_progression_service),
    db: AsyncSession = Depends(get_db),
):
    await characters.get_owned(auth.account_id, character_id)
    result = await allocation.allocate_skills(
        character_id,
        body.allocations,
        actor_account_id=auth.account_id,
    )
    snap = await progression.get_for_character(character_id, use_cache=False)
    await db.commit()
    return _allocation_mutation_response(character_id, snap, result)


@router.post(
    "/{character_id}/progression/allocate/vital",
    response_model=AllocationMutationResponse,
)
async def allocate_own_vital(
    character_id: UUID,
    body: AllocateVitalRequest,
    auth: AuthContext = Depends(get_current_auth),
    characters: CharacterService = Depends(get_character_service),
    allocation: AllocationService = Depends(get_allocation_service),
    progression: ProgressionService = Depends(get_progression_service),
    db: AsyncSession = Depends(get_db),
):
    await characters.get_owned(auth.account_id, character_id)
    result = await allocation.allocate_vital(
        character_id,
        body.vital,
        actor_account_id=auth.account_id,
    )
    snap = await progression.get_for_character(character_id, use_cache=False)
    await db.commit()
    return _allocation_mutation_response(character_id, snap, result)
