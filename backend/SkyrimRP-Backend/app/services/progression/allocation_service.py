"""AllocationService — gasta skill/vital/perk points (autoritativo)."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, Mapping
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import CONFLICT, TARGET_NOT_FOUND, VALIDATION_ERROR, AppError
from app.core.security_utils import utcnow
from app.domain.progression.allocation import (
    AllocationState,
    VitalStat,
    mark_perk_points_applied,
    normalize_skills,
    validate_skill_spend,
    validate_vital_choice,
)
from app.domain.progression.enums import ProgressionEventType
from app.domain.progression.rules import get_next_level_progression
from app.models.progression import CharacterProgressionRow
from app.services.audit import AuditService
from app.services.progression.cache import ProgressionCache
from app.services.progression.experience_service import ExperienceService
from app.services.progression.lock import ProgressionDistributedLock, ProgressionLockError

logger = logging.getLogger(__name__)


@dataclass(slots=True)
class AllocationMutationResult:
    character_id: UUID
    allocation: AllocationState
    event: str
    spent: int = 0
    vital: str | None = None


def row_to_allocation(row: CharacterProgressionRow) -> AllocationState:
    return AllocationState(
        unspent_skill_points=int(row.unspent_skill_points or 0),
        unspent_perk_points=int(row.unspent_perk_points or 0),
        unspent_vital_choices=int(row.unspent_vital_choices or 0),
        health_bonus=int(row.health_bonus or 0),
        magicka_bonus=int(row.magicka_bonus or 0),
        stamina_bonus=int(row.stamina_bonus or 0),
        skills=normalize_skills(row.skills if isinstance(row.skills, dict) else {}),
        perk_points_applied=int(row.perk_points_applied or 0),
    )


def apply_allocation_to_row(row: CharacterProgressionRow, state: AllocationState) -> None:
    row.unspent_skill_points = state.unspent_skill_points
    row.unspent_perk_points = state.unspent_perk_points
    row.unspent_vital_choices = state.unspent_vital_choices
    row.health_bonus = state.health_bonus
    row.magicka_bonus = state.magicka_bonus
    row.stamina_bonus = state.stamina_bonus
    row.skills = dict(state.skills)
    row.perk_points_applied = state.perk_points_applied
    row.updated_at = utcnow()


class AllocationService:
    def __init__(
        self,
        db: AsyncSession,
        redis: Any | None = None,
        *,
        experience: ExperienceService | None = None,
        audit: AuditService | None = None,
        lock: ProgressionDistributedLock | None = None,
        cache: ProgressionCache | None = None,
    ) -> None:
        self._db = db
        self._redis = redis
        self._experience = experience or ExperienceService(db, redis)
        self._audit = audit or AuditService(db)
        self._lock = lock or (ProgressionDistributedLock(redis) if redis is not None else None)
        self._cache = cache or ProgressionCache(redis)

    async def get_allocation(self, character_id: UUID) -> AllocationState:
        row = await self._experience.ensure_progression(character_id)
        return row_to_allocation(row)

    async def allocate_skills(
        self,
        character_id: UUID,
        allocations: Mapping[str, int],
        *,
        actor_account_id: UUID | None = None,
    ) -> AllocationMutationResult:
        return await self._mutate(
            character_id,
            actor_account_id=actor_account_id,
            event=ProgressionEventType.SKILLS_ALLOCATED.value,
            mutator=lambda state: validate_skill_spend(state, allocations),
        )

    async def allocate_vital(
        self,
        character_id: UUID,
        vital: VitalStat | str,
        *,
        actor_account_id: UUID | None = None,
    ) -> AllocationMutationResult:
        vital_enum = VitalStat(vital) if not isinstance(vital, VitalStat) else vital

        def _mut(state: AllocationState) -> tuple[AllocationState, int]:
            return validate_vital_choice(state, vital_enum), 1

        result = await self._mutate(
            character_id,
            actor_account_id=actor_account_id,
            event=ProgressionEventType.VITAL_ALLOCATED.value,
            mutator=_mut,
        )
        result.vital = vital_enum.value
        return result

    async def acknowledge_perk_points_applied(
        self,
        character_id: UUID,
        amount: int,
        *,
        actor_account_id: UUID | None = None,
    ) -> AllocationMutationResult:
        """Gamemode confirma que addPerkPoints foi aplicado no cliente."""

        def _mut(state: AllocationState) -> tuple[AllocationState, int]:
            return mark_perk_points_applied(state, int(amount)), int(amount)

        return await self._mutate(
            character_id,
            actor_account_id=actor_account_id,
            event=ProgressionEventType.PERK_POINTS_APPLIED.value,
            mutator=_mut,
        )

    async def _mutate(
        self,
        character_id: UUID,
        *,
        actor_account_id: UUID | None,
        event: str,
        mutator: Any,
    ) -> AllocationMutationResult:
        handle = None
        if self._lock is not None:
            try:
                handle = await self._lock.acquire(character_id)
            except ProgressionLockError as exc:
                raise AppError(CONFLICT, str(exc), status_code=409, metadata={"code": exc.code}) from exc

        try:
            await self._experience.ensure_progression(character_id)
            row = await self._db.scalar(
                select(CharacterProgressionRow)
                .where(CharacterProgressionRow.character_id == character_id)
                .with_for_update()
            )
            if row is None:
                raise AppError(TARGET_NOT_FOUND, "Progressão não encontrada.", status_code=404)

            current = row_to_allocation(row)
            try:
                new_state, spent = mutator(current)
            except ValueError as exc:
                raise AppError(VALIDATION_ERROR, str(exc), status_code=422) from exc

            apply_allocation_to_row(row, new_state)
            await self._db.flush()

            await self._audit.log(
                event_type=event,
                result="success",
                account_id=actor_account_id,
                character_id=character_id,
                metadata={
                    "spent": spent,
                    "allocation": new_state.to_dict(),
                    "previous": current.to_dict(),
                },
            )

            thresholds = await self._experience.ensure_level_table()
            snap = get_next_level_progression(int(row.xp), thresholds)
            await self._experience.publish_allocation_state(
                character_id,
                snap,
                new_state,
                enqueue_sync=True,
            )

            return AllocationMutationResult(
                character_id=character_id,
                allocation=new_state,
                event=event,
                spent=spent,
            )
        finally:
            if handle is not None and self._lock is not None:
                await self._lock.release(handle)
