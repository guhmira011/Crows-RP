"""ProgressionService — consultas e sincronização SkyMP."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.progression.allocation import AllocationState
from app.domain.progression.rules import ProgressionSnapshot
from app.services.progression.allocation_service import AllocationService
from app.services.progression.cache import ProgressionCache
from app.services.progression.experience_service import ExperienceService, XpMutationResult


class ProgressionService:
    """Fachada de leitura / sync. Mutações de XP passam por ExperienceService."""

    def __init__(
        self,
        db: AsyncSession,
        redis: Any | None = None,
        *,
        experience: ExperienceService | None = None,
        allocation: AllocationService | None = None,
        cache: ProgressionCache | None = None,
    ) -> None:
        self._db = db
        self._redis = redis
        self._cache = cache or ProgressionCache(redis)
        self._experience = experience or ExperienceService(db, redis, cache=self._cache)
        self._allocation = allocation or AllocationService(
            db, redis, experience=self._experience, cache=self._cache
        )

    @property
    def experience(self) -> ExperienceService:
        return self._experience

    @property
    def allocation(self) -> AllocationService:
        return self._allocation

    async def get_for_character(self, character_id: UUID, *, use_cache: bool = True) -> ProgressionSnapshot:
        return await self._experience.get_snapshot(character_id, use_cache=use_cache)

    async def get_full(
        self, character_id: UUID, *, use_cache: bool = True
    ) -> tuple[ProgressionSnapshot, AllocationState]:
        snap = await self._experience.get_snapshot(character_id, use_cache=use_cache)
        allocation = await self._experience.get_allocation(character_id)
        return snap, allocation

    async def ensure_for_character(self, character_id: UUID) -> ProgressionSnapshot:
        await self._experience.ensure_progression(character_id)
        return await self._experience.get_snapshot(character_id, use_cache=False)

    async def sync_payload(self, character_id: UUID) -> dict[str, Any]:
        snap, allocation = await self.get_full(character_id, use_cache=False)
        return {
            "character_id": str(character_id),
            "level": snap.level,
            "xp": snap.xp,
            "next_level_xp": snap.next_level_xp,
            "current_level_xp": snap.current_level_xp,
            "xp_into_level": snap.xp_into_level,
            "xp_required_for_next": snap.xp_required_for_next,
            "allocation": allocation.to_dict(),
            "unspent_skill_points": allocation.unspent_skill_points,
            "unspent_perk_points": allocation.unspent_perk_points,
            "unspent_vital_choices": allocation.unspent_vital_choices,
            "health_bonus": allocation.health_bonus,
            "magicka_bonus": allocation.magicka_bonus,
            "stamina_bonus": allocation.stamina_bonus,
            "skills": dict(allocation.skills),
            "perk_points_applied": allocation.perk_points_applied,
        }

    async def on_character_ready(self, character_id: UUID) -> dict[str, Any]:
        payload = await self.sync_payload(character_id)
        await self._cache.set(character_id, payload)
        return payload

    async def drain_pending_syncs(self, *, limit: int = 50) -> list[dict[str, Any]]:
        return await self._cache.drain_sync_queue(limit=limit)

    async def add_xp(self, *args: Any, **kwargs: Any) -> XpMutationResult:
        return await self._experience.add_xp(*args, **kwargs)
