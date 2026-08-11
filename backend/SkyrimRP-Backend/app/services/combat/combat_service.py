"""CombatService — spawns server-side + kill → XP autoritativo (Crows + vanilla)."""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import CONFLICT, TARGET_NOT_FOUND, VALIDATION_ERROR, AppError
from app.core.security_utils import utcnow
from app.models import Character
from app.models.combat import (
    DEFAULT_COMBAT_XP_REWARDS,
    VANILLA_DEFAULT_BASE_XP,
    VANILLA_DEFAULT_XP_PER_LEVEL,
    CombatXpReferenceOverrideRow,
    CombatXpRewardRow,
)
from app.services.audit import AuditService
from app.services.progression.experience_service import ExperienceService, XpMutationResult

logger = logging.getLogger(__name__)

SPAWN_KEY_PREFIX = "combat:spawn:"
SPAWN_TTL_SECONDS = 3600


def normalize_form_desc(value: str | None) -> str | None:
    """Normaliza `hex:plugin` ou `0xHEX` para chave canônica lowercase."""
    if value is None:
        return None
    text = str(value).strip().lower()
    if not text:
        return None
    if ":" in text:
        form_part, plugin = text.split(":", 1)
        form_part = form_part[2:] if form_part.startswith("0x") else form_part
        try:
            return f"{int(form_part, 16):x}:{plugin.strip()}"
        except ValueError:
            return text
    form_part = text[2:] if text.startswith("0x") else text
    try:
        return f"{int(form_part, 16):x}"
    except ValueError:
        return text


@dataclass(slots=True)
class ResolvedReward:
    amount_base: int
    xp_per_level: int
    template_id: str | None
    source_rule: str  # reference_override | base_form | template | vanilla_default | none
    display_name: str | None = None


@dataclass(slots=True)
class CombatKillResult:
    awarded: bool
    idempotent_replay: bool
    spawn_id: str
    template_id: str | None
    amount: int
    source_rule: str | None = None
    xp_result: XpMutationResult | None = None
    reason: str | None = None


class CombatService:
    """
    Autoridade de combate para XP:
    - registra spawns (Crows place OU vanilla discovery)
    - resolve XP: reference override > base_form_desc > template_id > 0
    - concede via ExperienceService.award_combat_xp
    """

    def __init__(
        self,
        db: AsyncSession,
        redis: Any | None = None,
        *,
        experience: ExperienceService | None = None,
        audit: AuditService | None = None,
    ) -> None:
        self._db = db
        self._redis = redis
        self._experience = experience or ExperienceService(db, redis)
        self._audit = audit or AuditService(db)

    async def ensure_rewards_seeded(self) -> None:
        existing = await self._db.scalar(select(CombatXpRewardRow).limit(1))
        if existing is not None:
            return
        now = utcnow()
        for template_id, display_name, base_xp, xp_per_level in DEFAULT_COMBAT_XP_REWARDS:
            self._db.add(
                CombatXpRewardRow(
                    template_id=template_id,
                    display_name=display_name,
                    base_xp=base_xp,
                    xp_per_level=xp_per_level,
                    enabled=True,
                    created_at=now,
                    updated_at=now,
                )
            )
        await self._db.flush()

    async def get_reward(self, template_id: str) -> CombatXpRewardRow | None:
        await self.ensure_rewards_seeded()
        row = await self._db.get(CombatXpRewardRow, template_id)
        if row is None or not bool(getattr(row, "enabled", True)):
            return None
        return row

    async def get_reward_by_base_form(self, base_form_desc: str) -> CombatXpRewardRow | None:
        await self.ensure_rewards_seeded()
        norm = normalize_form_desc(base_form_desc)
        if not norm:
            return None
        row = await self._db.scalar(
            select(CombatXpRewardRow).where(CombatXpRewardRow.base_form_desc == norm)
        )
        if row is None or not bool(getattr(row, "enabled", True)):
            return None
        return row

    async def get_reference_override(self, reference_form_desc: str) -> CombatXpReferenceOverrideRow | None:
        norm = normalize_form_desc(reference_form_desc)
        if not norm:
            return None
        row = await self._db.get(CombatXpReferenceOverrideRow, norm)
        if row is None or not bool(row.enabled):
            return None
        return row

    def calculate_xp(self, *, base_xp: int, xp_per_level: int, monster_level: int) -> int:
        level = max(1, int(monster_level))
        amount = int(base_xp) + (level - 1) * int(xp_per_level)
        return max(0, amount)

    async def resolve_reward(
        self,
        *,
        template_id: str | None = None,
        base_form_desc: str | None = None,
        reference_form_desc: str | None = None,
        monster_level: int = 1,
    ) -> ResolvedReward:
        """
        Prioridade:
        1. override por reference FormDesc
        2. regra por base FormDesc
        3. regra por template_id
        4. vanilla com FormDesc → default (bandidos/vampiros/etc. não mapeados)
        5. nenhuma → 0 XP
        """
        ref = await self.get_reference_override(reference_form_desc or "")
        if ref is not None:
            return ResolvedReward(
                amount_base=int(ref.base_xp),
                xp_per_level=int(ref.xp_per_level),
                template_id=template_id,
                source_rule="reference_override",
                display_name=ref.display_name,
            )

        by_base = await self.get_reward_by_base_form(base_form_desc or "")
        if by_base is not None:
            return ResolvedReward(
                amount_base=int(by_base.base_xp),
                xp_per_level=int(by_base.xp_per_level),
                template_id=by_base.template_id,
                source_rule="base_form",
                display_name=by_base.display_name,
            )

        if template_id:
            by_tpl = await self.get_reward(template_id.strip())
            if by_tpl is not None:
                return ResolvedReward(
                    amount_base=int(by_tpl.base_xp),
                    xp_per_level=int(by_tpl.xp_per_level),
                    template_id=by_tpl.template_id,
                    source_rule="template",
                    display_name=by_tpl.display_name,
                )

        has_vanilla_form = bool(
            normalize_form_desc(base_form_desc) or normalize_form_desc(reference_form_desc)
        )
        if has_vanilla_form:
            return ResolvedReward(
                amount_base=VANILLA_DEFAULT_BASE_XP,
                xp_per_level=VANILLA_DEFAULT_XP_PER_LEVEL,
                template_id=template_id or "vanilla",
                source_rule="vanilla_default",
                display_name="Vanilla NPC",
            )

        return ResolvedReward(
            amount_base=0,
            xp_per_level=0,
            template_id=template_id,
            source_rule="none",
        )

    async def register_spawn(
        self,
        *,
        spawn_id: str,
        template_id: str | None = None,
        level: int = 1,
        encounter_id: str | None = None,
        zone_id: str | None = None,
        base_form_desc: str | None = None,
        reference_form_desc: str | None = None,
        cell_desc: str | None = None,
    ) -> dict[str, Any]:
        spawn_id = spawn_id.strip()
        if not spawn_id:
            raise AppError(VALIDATION_ERROR, "spawn_id é obrigatório.", status_code=422)

        resolved = await self.resolve_reward(
            template_id=template_id,
            base_form_desc=base_form_desc,
            reference_form_desc=reference_form_desc,
            monster_level=level,
        )
        # Vanilla: permitir registrar só se houver recompensa; Crows templates exigem match
        if resolved.source_rule == "none":
            # Mantém compat com fluxos antigos que só passam templateId
            if template_id and not base_form_desc and not reference_form_desc:
                raise AppError(TARGET_NOT_FOUND, f"Template sem XP configurado: {template_id}", status_code=404)
            logger.info(
                "[VanillaNPC] combat spawn skipped — no reward spawnId=%s base=%s ref=%s",
                spawn_id,
                normalize_form_desc(base_form_desc),
                normalize_form_desc(reference_form_desc),
            )
            return {
                "spawn_id": spawn_id,
                "skipped": True,
                "reason": "no_reward",
            }

        level = max(1, int(level))
        payload = {
            "spawn_id": spawn_id,
            "template_id": resolved.template_id or (template_id or "").strip() or None,
            "level": level,
            "encounter_id": encounter_id,
            "zone_id": zone_id,
            "base_form_desc": normalize_form_desc(base_form_desc),
            "reference_form_desc": normalize_form_desc(reference_form_desc),
            "cell_desc": normalize_form_desc(cell_desc) if cell_desc else cell_desc,
            "source_rule": resolved.source_rule,
            "registered_at": utcnow().isoformat(),
        }
        if self._redis is not None:
            try:
                await self._redis.set(
                    f"{SPAWN_KEY_PREFIX}{spawn_id}",
                    json.dumps(payload),
                    ex=SPAWN_TTL_SECONDS,
                )
            except Exception:  # noqa: BLE001
                logger.warning("combat spawn redis register failed", exc_info=True)
        logger.info(
            "[VanillaNPC] combat spawn registered spawnId=%s rule=%s template=%s base=%s ref=%s",
            spawn_id,
            resolved.source_rule,
            payload.get("template_id"),
            payload.get("base_form_desc"),
            payload.get("reference_form_desc"),
        )
        return payload

    async def unregister_spawn(self, spawn_id: str) -> None:
        if self._redis is None:
            return
        try:
            await self._redis.delete(f"{SPAWN_KEY_PREFIX}{spawn_id}")
        except Exception:  # noqa: BLE001
            logger.warning("combat spawn redis delete failed", exc_info=True)

    async def _load_spawn(self, spawn_id: str) -> dict[str, Any] | None:
        if self._redis is None:
            return None
        try:
            raw = await self._redis.get(f"{SPAWN_KEY_PREFIX}{spawn_id}")
        except Exception:  # noqa: BLE001
            logger.warning("combat spawn redis get failed", exc_info=True)
            return None
        if not raw:
            return None
        text = raw.decode() if isinstance(raw, bytes) else raw
        try:
            data = json.loads(text)
            return data if isinstance(data, dict) else None
        except json.JSONDecodeError:
            return None

    async def report_kill(
        self,
        *,
        killer_character_id: UUID,
        spawn_id: str,
        template_id: str | None = None,
        monster_level: int | None = None,
        encounter_id: str | None = None,
        base_form_desc: str | None = None,
        reference_form_desc: str | None = None,
        cell_desc: str | None = None,
        killer_actor_form_id: int | None = None,
    ) -> CombatKillResult:
        spawn_id = spawn_id.strip()
        if not spawn_id:
            raise AppError(VALIDATION_ERROR, "spawn_id obrigatório.", status_code=422)

        character = await self._db.get(Character, killer_character_id)
        if character is None:
            raise AppError(TARGET_NOT_FOUND, "Personagem killer não encontrado.", status_code=404)

        spawn = await self._load_spawn(spawn_id)
        if spawn is not None:
            if spawn.get("encounter_id") and encounter_id and spawn["encounter_id"] != encounter_id:
                raise AppError(CONFLICT, "encounter_id não confere com o spawn.", status_code=409)
            template_id = template_id or spawn.get("template_id")
            base_form_desc = base_form_desc or spawn.get("base_form_desc")
            reference_form_desc = reference_form_desc or spawn.get("reference_form_desc")
            cell_desc = cell_desc or spawn.get("cell_desc")
            resolved_level = max(1, int(spawn.get("level") or monster_level or 1))
        else:
            resolved_level = max(1, int(monster_level or 1))

        resolved = await self.resolve_reward(
            template_id=template_id,
            base_form_desc=base_form_desc,
            reference_form_desc=reference_form_desc,
            monster_level=resolved_level,
        )
        amount = self.calculate_xp(
            base_xp=resolved.amount_base,
            xp_per_level=resolved.xp_per_level,
            monster_level=resolved_level,
        )

        if resolved.source_rule == "none" or amount <= 0:
            await self.unregister_spawn(spawn_id)
            logger.info(
                "[VanillaNPC] XP reward resolved → 0 spawnId=%s base=%s ref=%s template=%s",
                spawn_id,
                normalize_form_desc(base_form_desc),
                normalize_form_desc(reference_form_desc),
                template_id,
            )
            return CombatKillResult(
                awarded=False,
                idempotent_replay=False,
                spawn_id=spawn_id,
                template_id=resolved.template_id or template_id,
                amount=0,
                source_rule=resolved.source_rule,
                reason="no_reward" if resolved.source_rule == "none" else "zero_xp",
            )

        logger.info(
            "[VanillaNPC] XP reward resolved spawnId=%s rule=%s xp=%s base=%s ref=%s",
            spawn_id,
            resolved.source_rule,
            amount,
            normalize_form_desc(base_form_desc),
            normalize_form_desc(reference_form_desc),
        )

        result = await self._experience.award_combat_xp(
            killer_character_id,
            victim_spawn_id=spawn_id,
            victim_type=resolved.template_id or template_id or "vanilla",
            amount=amount,
            metadata={
                "monster_level": resolved_level,
                "encounter_id": encounter_id or (spawn or {}).get("encounter_id"),
                "base_xp": resolved.amount_base,
                "xp_per_level": resolved.xp_per_level,
                "source_rule": resolved.source_rule,
                "base_form_desc": normalize_form_desc(base_form_desc),
                "reference_form_desc": normalize_form_desc(reference_form_desc),
                "cell_desc": cell_desc,
                "killer_actor_form_id": killer_actor_form_id,
            },
        )
        await self.unregister_spawn(spawn_id)

        if result.idempotent_replay:
            logger.info(
                "[VanillaNPC] duplicate death ignored spawnId=%s characterId=%s",
                spawn_id,
                killer_character_id,
            )
        else:
            logger.info(
                "[VanillaNPC] XP granted spawnId=%s characterId=%s xp=%s rule=%s",
                spawn_id,
                killer_character_id,
                amount,
                resolved.source_rule,
            )

        return CombatKillResult(
            awarded=not result.idempotent_replay and result.amount > 0,
            idempotent_replay=result.idempotent_replay,
            spawn_id=spawn_id,
            template_id=resolved.template_id or template_id,
            amount=result.amount if result.idempotent_replay else amount,
            source_rule=resolved.source_rule,
            xp_result=result,
        )

    async def list_rewards(self) -> list[CombatXpRewardRow]:
        await self.ensure_rewards_seeded()
        return list(await self._db.scalars(select(CombatXpRewardRow).order_by(CombatXpRewardRow.template_id)))
