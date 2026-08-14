"""ExperienceService — única porta de mutação de XP / Level."""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.inventory.skymp import is_character_online
from app.core.errors import CONFLICT, TARGET_NOT_FOUND, VALIDATION_ERROR, AppError
from app.core.ids import new_uuid7
from app.core.security_utils import utcnow
from app.domain.progression.allocation import AllocationState, apply_level_rewards, normalize_skills
from app.domain.progression.enums import ProgressionEventType, XpSource
from app.domain.progression.rules import (
    LevelThreshold,
    ProgressionSnapshot,
    build_default_level_table,
    calculate_level,
    get_next_level_progression,
    xp_for_level,
)
from app.models import Character
from app.models.progression import CharacterProgressionRow, LevelProgressionRow, XpTransactionRow
from app.services.audit import AuditService
from app.services.progression.cache import ProgressionCache
from app.services.progression.lock import ProgressionDistributedLock, ProgressionLockError

logger = logging.getLogger(__name__)

MAX_XP_AMOUNT = 10_000_000
GAMEPLAY_SOURCES = frozenset(
    {
        XpSource.COMBAT,
        XpSource.QUEST,
        XpSource.JOB,
        XpSource.CRAFT,
        XpSource.DISCOVERY,
        XpSource.ROLEPLAY,
        XpSource.EVENT,
        XpSource.ACHIEVEMENT,
        XpSource.SYSTEM,
    }
)


@dataclass(slots=True)
class XpMutationResult:
    character_id: UUID
    transaction_id: UUID | None
    amount: int
    previous_xp: int
    new_xp: int
    previous_level: int
    new_level: int
    levels_gained: int
    level_up: bool
    level_down: bool
    idempotent_replay: bool = False
    snapshot: ProgressionSnapshot | None = None
    events: list[str] = field(default_factory=list)


class ExperienceService:
    """
    Único ponto de entrada para mutações de XP.

    Nenhum outro módulo deve alterar character_progression.xp/level diretamente.
    """

    def __init__(
        self,
        db: AsyncSession,
        redis: Any | None = None,
        *,
        audit: AuditService | None = None,
        lock: ProgressionDistributedLock | None = None,
        cache: ProgressionCache | None = None,
    ) -> None:
        self._db = db
        self._redis = redis
        self._audit = audit or AuditService(db)
        self._lock = lock or (ProgressionDistributedLock(redis) if redis is not None else None)
        self._cache = cache or ProgressionCache(redis)
        self._thresholds_cache: list[LevelThreshold] | None = None

    async def ensure_level_table(self) -> list[LevelThreshold]:
        if self._thresholds_cache is not None:
            return self._thresholds_cache
        rows = list(await self._db.scalars(select(LevelProgressionRow).order_by(LevelProgressionRow.level)))
        if not rows:
            for t in build_default_level_table(100):
                self._db.add(LevelProgressionRow(level=t.level, xp_required=t.xp_required))
            await self._db.flush()
            rows = list(await self._db.scalars(select(LevelProgressionRow).order_by(LevelProgressionRow.level)))
        self._thresholds_cache = [LevelThreshold(level=r.level, xp_required=int(r.xp_required)) for r in rows]
        return self._thresholds_cache

    async def ensure_progression(self, character_id: UUID) -> CharacterProgressionRow:
        character = await self._db.get(Character, character_id)
        if character is None:
            raise AppError(TARGET_NOT_FOUND, "Personagem não encontrado.", status_code=404)
        row = await self._db.get(CharacterProgressionRow, character_id)
        if row is not None:
            return row
        thresholds = await self.ensure_level_table()
        row = CharacterProgressionRow(
            character_id=character_id,
            xp=0,
            level=calculate_level(0, thresholds),
            unspent_skill_points=0,
            unspent_perk_points=0,
            unspent_vital_choices=0,
            health_bonus=0,
            magicka_bonus=0,
            stamina_bonus=0,
            perk_points_applied=0,
            skills={},
            created_at=utcnow(),
            updated_at=utcnow(),
        )
        try:
            async with self._db.begin_nested():
                self._db.add(row)
                await self._db.flush()
        except IntegrityError:
            row = await self._db.get(CharacterProgressionRow, character_id)
            if row is None:
                raise AppError(TARGET_NOT_FOUND, "Falha ao inicializar progressão.", status_code=500)
            return row
        return row

    def allocation_from_row(self, row: CharacterProgressionRow) -> AllocationState:
        return AllocationState(
            unspent_skill_points=int(getattr(row, "unspent_skill_points", 0) or 0),
            unspent_perk_points=int(getattr(row, "unspent_perk_points", 0) or 0),
            unspent_vital_choices=int(getattr(row, "unspent_vital_choices", 0) or 0),
            health_bonus=int(getattr(row, "health_bonus", 0) or 0),
            magicka_bonus=int(getattr(row, "magicka_bonus", 0) or 0),
            stamina_bonus=int(getattr(row, "stamina_bonus", 0) or 0),
            skills=normalize_skills(row.skills if isinstance(getattr(row, "skills", None), dict) else {}),
            perk_points_applied=int(getattr(row, "perk_points_applied", 0) or 0),
        )

    async def get_snapshot(self, character_id: UUID, *, use_cache: bool = True) -> ProgressionSnapshot:
        if use_cache:
            cached = await self._cache.get(character_id)
            if cached and "xp" in cached and "level" in cached:
                thresholds = await self.ensure_level_table()
                return get_next_level_progression(int(cached["xp"]), thresholds)
        row = await self.ensure_progression(character_id)
        thresholds = await self.ensure_level_table()
        snap = get_next_level_progression(int(row.xp), thresholds)
        await self._publish_state(
            character_id,
            snap,
            self.allocation_from_row(row),
            enqueue_sync=False,
        )
        return snap

    async def get_allocation(self, character_id: UUID) -> AllocationState:
        row = await self.ensure_progression(character_id)
        return self.allocation_from_row(row)

    async def add_xp(
        self,
        character_id: UUID,
        amount: int,
        source: XpSource | str,
        *,
        source_id: str | None = None,
        reason: str | None = None,
        idempotency_key: str | None = None,
        metadata: dict[str, Any] | None = None,
        allow_negative: bool = False,
        actor_account_id: UUID | None = None,
    ) -> XpMutationResult:
        if allow_negative:
            if amount == 0:
                raise AppError(VALIDATION_ERROR, "amount não pode ser zero.", status_code=422)
        else:
            if amount <= 0:
                raise AppError(VALIDATION_ERROR, "amount deve ser positivo.", status_code=422)
            if amount > MAX_XP_AMOUNT:
                raise AppError(VALIDATION_ERROR, "amount excede o máximo permitido.", status_code=422)

        source_enum = XpSource(source) if not isinstance(source, XpSource) else source
        if not allow_negative and amount < 0:
            raise AppError(VALIDATION_ERROR, "Gameplay não pode enviar XP negativo.", status_code=422)
        if allow_negative and amount < 0 and source_enum not in {XpSource.ADMIN, XpSource.SYSTEM}:
            raise AppError(VALIDATION_ERROR, "Remoção de XP requer source ADMIN ou SYSTEM.", status_code=422)

        key = idempotency_key or f"{source_enum.value}:{source_id or new_uuid7()}:{character_id}:{amount}"
        if len(key) > 160:
            raise AppError(VALIDATION_ERROR, "idempotency_key muito longa.", status_code=422)

        return await self._mutate(
            character_id=character_id,
            amount=int(amount),
            source=source_enum,
            source_id=source_id,
            reason=reason,
            idempotency_key=key,
            metadata=metadata,
            actor_account_id=actor_account_id,
        )

    async def remove_xp(
        self,
        character_id: UUID,
        amount: int,
        *,
        reason: str | None = None,
        idempotency_key: str | None = None,
        metadata: dict[str, Any] | None = None,
        actor_account_id: UUID | None = None,
        source: XpSource = XpSource.ADMIN,
    ) -> XpMutationResult:
        if amount <= 0:
            raise AppError(VALIDATION_ERROR, "amount de remoção deve ser positivo.", status_code=422)
        return await self.add_xp(
            character_id,
            -int(amount),
            source,
            reason=reason,
            idempotency_key=idempotency_key or f"ADMIN:remove:{character_id}:{new_uuid7()}",
            metadata=metadata,
            allow_negative=True,
            actor_account_id=actor_account_id,
        )

    async def set_level(
        self,
        character_id: UUID,
        level: int,
        *,
        reason: str | None = None,
        idempotency_key: str | None = None,
        metadata: dict[str, Any] | None = None,
        actor_account_id: UUID | None = None,
    ) -> XpMutationResult:
        thresholds = await self.ensure_level_table()
        if level < 1 or level > thresholds[-1].level:
            raise AppError(
                VALIDATION_ERROR,
                f"level deve estar entre 1 e {thresholds[-1].level}.",
                status_code=422,
            )
        target_xp = xp_for_level(level, thresholds)
        row = await self.ensure_progression(character_id)
        delta = int(target_xp) - int(row.xp)
        if delta == 0:
            snap = get_next_level_progression(int(row.xp), thresholds)
            return XpMutationResult(
                character_id=character_id,
                transaction_id=None,
                amount=0,
                previous_xp=int(row.xp),
                new_xp=int(row.xp),
                previous_level=int(row.level),
                new_level=int(row.level),
                levels_gained=0,
                level_up=False,
                level_down=False,
                snapshot=snap,
            )
        meta = dict(metadata or {})
        meta["set_level"] = level
        meta["operation"] = "set_level"
        return await self.add_xp(
            character_id,
            delta,
            XpSource.ADMIN,
            reason=reason or f"set_level:{level}",
            idempotency_key=idempotency_key or f"ADMIN:set_level:{character_id}:{level}:{new_uuid7()}",
            metadata=meta,
            allow_negative=True,
            actor_account_id=actor_account_id,
        )

    async def award_combat_xp(
        self,
        killer_character_id: UUID,
        *,
        victim_spawn_id: str,
        victim_type: str | None = None,
        amount: int,
        metadata: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
    ) -> XpMutationResult:
        """
        Preparação para Combat XP (Fase futura).

        Idempotency: COMBAT:{spawn_id}:DEATH  (solo)
                     COMBAT:{spawn_id}:DEATH:{characterId} (party share)
        A validação de kill (NPC existia, spawn server-side, etc.) fica no CombatService.
        """
        meta = dict(metadata or {})
        meta["victim_spawn_id"] = victim_spawn_id
        if victim_type:
            meta["victim_type"] = victim_type
        return await self.add_xp(
            killer_character_id,
            amount,
            XpSource.COMBAT,
            source_id=victim_spawn_id,
            reason=f"combat_kill:{victim_type or 'unknown'}",
            idempotency_key=idempotency_key or f"COMBAT:{victim_spawn_id}:DEATH",
            metadata=meta,
        )

    async def _mutate(
        self,
        *,
        character_id: UUID,
        amount: int,
        source: XpSource,
        source_id: str | None,
        reason: str | None,
        idempotency_key: str,
        metadata: dict[str, Any] | None,
        actor_account_id: UUID | None,
    ) -> XpMutationResult:
        existing = await self._db.scalar(
            select(XpTransactionRow).where(XpTransactionRow.idempotency_key == idempotency_key)
        )
        if existing is not None:
            thresholds = await self.ensure_level_table()
            snap = get_next_level_progression(int(existing.new_xp), thresholds)
            return XpMutationResult(
                character_id=character_id,
                transaction_id=existing.id,
                amount=int(existing.amount),
                previous_xp=int(existing.previous_xp),
                new_xp=int(existing.new_xp),
                previous_level=int(existing.previous_level),
                new_level=int(existing.new_level),
                levels_gained=int(existing.new_level) - int(existing.previous_level),
                level_up=int(existing.new_level) > int(existing.previous_level),
                level_down=int(existing.new_level) < int(existing.previous_level),
                idempotent_replay=True,
                snapshot=snap,
            )

        handle = None
        if self._lock is not None:
            try:
                handle = await self._lock.acquire(character_id)
            except ProgressionLockError as exc:
                raise AppError(CONFLICT, str(exc), status_code=409, metadata={"code": exc.code}) from exc

        try:
            # Re-check idempotency sob lock
            existing = await self._db.scalar(
                select(XpTransactionRow).where(XpTransactionRow.idempotency_key == idempotency_key)
            )
            if existing is not None:
                thresholds = await self.ensure_level_table()
                snap = get_next_level_progression(int(existing.new_xp), thresholds)
                return XpMutationResult(
                    character_id=character_id,
                    transaction_id=existing.id,
                    amount=int(existing.amount),
                    previous_xp=int(existing.previous_xp),
                    new_xp=int(existing.new_xp),
                    previous_level=int(existing.previous_level),
                    new_level=int(existing.new_level),
                    levels_gained=int(existing.new_level) - int(existing.previous_level),
                    level_up=int(existing.new_level) > int(existing.previous_level),
                    level_down=int(existing.new_level) < int(existing.previous_level),
                    idempotent_replay=True,
                    snapshot=snap,
                )

            await self.ensure_progression(character_id)
            row = await self._db.scalar(
                select(CharacterProgressionRow)
                .where(CharacterProgressionRow.character_id == character_id)
                .with_for_update()
            )
            if row is None:
                raise AppError(TARGET_NOT_FOUND, "Progressão não encontrada.", status_code=404)

            thresholds = await self.ensure_level_table()
            previous_xp = int(row.xp)
            previous_level = calculate_level(previous_xp, thresholds)
            new_xp = max(0, previous_xp + int(amount))
            new_level = calculate_level(new_xp, thresholds)
            applied_amount = new_xp - previous_xp

            tx = XpTransactionRow(
                id=new_uuid7(),
                character_id=character_id,
                amount=applied_amount,
                source=source.value,
                source_id=source_id,
                reason=reason,
                idempotency_key=idempotency_key,
                metadata_json=metadata,
                previous_xp=previous_xp,
                new_xp=new_xp,
                previous_level=previous_level,
                new_level=new_level,
                created_at=utcnow(),
            )
            try:
                async with self._db.begin_nested():
                    self._db.add(tx)
                    row.xp = new_xp
                    row.level = new_level
                    row.updated_at = utcnow()
                    await self._db.flush()
            except IntegrityError:
                existing = await self._db.scalar(
                    select(XpTransactionRow).where(XpTransactionRow.idempotency_key == idempotency_key)
                )
                if existing is None:
                    raise
                snap = get_next_level_progression(int(existing.new_xp), await self.ensure_level_table())
                return XpMutationResult(
                    character_id=character_id,
                    transaction_id=existing.id,
                    amount=int(existing.amount),
                    previous_xp=int(existing.previous_xp),
                    new_xp=int(existing.new_xp),
                    previous_level=int(existing.previous_level),
                    new_level=int(existing.new_level),
                    levels_gained=int(existing.new_level) - int(existing.previous_level),
                    level_up=int(existing.new_level) > int(existing.previous_level),
                    level_down=int(existing.new_level) < int(existing.previous_level),
                    idempotent_replay=True,
                    snapshot=snap,
                )

            snap = get_next_level_progression(new_xp, thresholds)
            levels_gained = new_level - previous_level
            events: list[str] = []
            if applied_amount > 0:
                events.append(ProgressionEventType.XP_GRANTED.value)
            elif applied_amount < 0:
                events.append(ProgressionEventType.XP_REMOVED.value)
            if levels_gained > 0:
                events.append(ProgressionEventType.CHARACTER_LEVEL_UP.value)
            elif levels_gained < 0:
                events.append(ProgressionEventType.CHARACTER_LEVEL_DOWN.value)
            if metadata and metadata.get("operation") == "set_level":
                events.append(ProgressionEventType.LEVEL_SET.value)

            allocation_before = self.allocation_from_row(row)
            allocation = apply_level_rewards(levels_gained, allocation_before)
            if levels_gained != 0:
                row.unspent_skill_points = allocation.unspent_skill_points
                row.unspent_perk_points = allocation.unspent_perk_points
                row.unspent_vital_choices = allocation.unspent_vital_choices
                row.updated_at = utcnow()
                await self._db.flush()
                if levels_gained > 0:
                    events.append(ProgressionEventType.SKILL_POINTS_GRANTED.value)
                    events.append(ProgressionEventType.PERK_POINTS_GRANTED.value)

            await self._audit.log(
                event_type=events[0] if events else "XP_MUTATION",
                result="success",
                account_id=actor_account_id,
                character_id=character_id,
                metadata={
                    "transaction_id": str(tx.id),
                    "amount": applied_amount,
                    "source": source.value,
                    "source_id": source_id,
                    "reason": reason,
                    "previous_xp": previous_xp,
                    "new_xp": new_xp,
                    "previous_level": previous_level,
                    "new_level": new_level,
                    "levels_gained": levels_gained,
                    "idempotency_key": idempotency_key,
                    "events": events,
                    "allocation": allocation.to_dict(),
                    **(metadata or {}),
                },
            )

            await self._publish_state(character_id, snap, allocation, enqueue_sync=True)

            return XpMutationResult(
                character_id=character_id,
                transaction_id=tx.id,
                amount=applied_amount,
                previous_xp=previous_xp,
                new_xp=new_xp,
                previous_level=previous_level,
                new_level=new_level,
                levels_gained=levels_gained,
                level_up=levels_gained > 0,
                level_down=levels_gained < 0,
                snapshot=snap,
                events=events,
            )
        finally:
            if handle is not None and self._lock is not None:
                await self._lock.release(handle)

    async def publish_allocation_state(
        self,
        character_id: UUID,
        snap: ProgressionSnapshot,
        allocation: AllocationState,
        *,
        enqueue_sync: bool,
    ) -> None:
        await self._publish_state(character_id, snap, allocation, enqueue_sync=enqueue_sync)

    async def _publish_state(
        self,
        character_id: UUID,
        snap: ProgressionSnapshot,
        allocation: AllocationState,
        *,
        enqueue_sync: bool,
    ) -> None:
        payload = {
            "character_id": str(character_id),
            "level": snap.level,
            "xp": snap.xp,
            "current_level_xp": snap.current_level_xp,
            "next_level_xp": snap.next_level_xp,
            "xp_into_level": snap.xp_into_level,
            "xp_required_for_next": snap.xp_required_for_next,
            "max_level": snap.max_level,
            "is_max_level": snap.is_max_level,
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
        await self._cache.set(character_id, payload)
        if enqueue_sync and self._redis is not None:
            try:
                online = await is_character_online(self._redis, character_id)
            except Exception:  # noqa: BLE001
                online = False
            if online:
                await self._cache.enqueue_sync(payload)

    async def list_history(
        self,
        character_id: UUID,
        *,
        limit: int = 50,
        offset: int = 0,
        source: str | None = None,
    ) -> list[XpTransactionRow]:
        await self.ensure_progression(character_id)
        stmt = (
            select(XpTransactionRow)
            .where(XpTransactionRow.character_id == character_id)
            .order_by(XpTransactionRow.created_at.desc())
            .limit(limit)
            .offset(offset)
        )
        if source:
            stmt = stmt.where(XpTransactionRow.source == source)
        return list(await self._db.scalars(stmt))
