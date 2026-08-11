"""Regras puras de alocação pós-level-up (skills, perks, vitais)."""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from typing import Mapping


SKILL_POINTS_PER_LEVEL = 3
PERK_POINTS_PER_LEVEL = 1
VITAL_CHOICES_PER_LEVEL = 1
VITAL_BONUS_AMOUNT = 10
MAX_POINTS_PER_SKILL = 100
MAX_TOTAL_SKILL_INVESTMENT = 300


class VitalStat(str, Enum):
    HEALTH = "Health"
    MAGICKA = "Magicka"
    STAMINA = "Stamina"


# Nomes alinhados aos ActorValues do Skyrim (aplicação no cliente).
ALLOCATABLE_SKILLS: frozenset[str] = frozenset(
    {
        "OneHanded",
        "TwoHanded",
        "Marksman",
        "Block",
        "HeavyArmor",
        "LightArmor",
        "Smithing",
        "Alteration",
        "Conjuration",
        "Destruction",
        "Illusion",
        "Restoration",
        "Enchanting",
        "Alchemy",
        "Sneak",
        "Lockpicking",
        "Pickpocket",
        "Speechcraft",
    }
)


@dataclass(frozen=True, slots=True)
class AllocationState:
    unspent_skill_points: int = 0
    unspent_perk_points: int = 0
    unspent_vital_choices: int = 0
    health_bonus: int = 0
    magicka_bonus: int = 0
    stamina_bonus: int = 0
    skills: dict[str, int] = field(default_factory=dict)
    perk_points_applied: int = 0

    def to_dict(self) -> dict:
        return {
            "unspent_skill_points": self.unspent_skill_points,
            "unspent_perk_points": self.unspent_perk_points,
            "unspent_vital_choices": self.unspent_vital_choices,
            "health_bonus": self.health_bonus,
            "magicka_bonus": self.magicka_bonus,
            "stamina_bonus": self.stamina_bonus,
            "skills": dict(self.skills),
            "perk_points_applied": self.perk_points_applied,
        }


def rewards_for_levels_gained(levels_gained: int) -> tuple[int, int, int]:
    """Retorna (skill_points, perk_points, vital_choices) a conceder."""
    if levels_gained <= 0:
        return 0, 0, 0
    return (
        levels_gained * SKILL_POINTS_PER_LEVEL,
        levels_gained * PERK_POINTS_PER_LEVEL,
        levels_gained * VITAL_CHOICES_PER_LEVEL,
    )


def clawback_for_levels_lost(levels_lost: int, state: AllocationState) -> AllocationState:
    """Reduz apenas pontos não gastos (nunca abaixo de zero)."""
    if levels_lost <= 0:
        return state
    skills_rm, perks_rm, vitals_rm = rewards_for_levels_gained(levels_lost)
    return AllocationState(
        unspent_skill_points=max(0, state.unspent_skill_points - skills_rm),
        unspent_perk_points=max(0, state.unspent_perk_points - perks_rm),
        unspent_vital_choices=max(0, state.unspent_vital_choices - vitals_rm),
        health_bonus=state.health_bonus,
        magicka_bonus=state.magicka_bonus,
        stamina_bonus=state.stamina_bonus,
        skills=dict(state.skills),
        perk_points_applied=state.perk_points_applied,
    )


def apply_level_rewards(levels_gained: int, state: AllocationState) -> AllocationState:
    if levels_gained > 0:
        sp, pp, vc = rewards_for_levels_gained(levels_gained)
        return AllocationState(
            unspent_skill_points=state.unspent_skill_points + sp,
            unspent_perk_points=state.unspent_perk_points + pp,
            unspent_vital_choices=state.unspent_vital_choices + vc,
            health_bonus=state.health_bonus,
            magicka_bonus=state.magicka_bonus,
            stamina_bonus=state.stamina_bonus,
            skills=dict(state.skills),
            perk_points_applied=state.perk_points_applied,
        )
    if levels_gained < 0:
        return clawback_for_levels_lost(-levels_gained, state)
    return state


def normalize_skills(raw: Mapping[str, object] | None) -> dict[str, int]:
    if not raw:
        return {}
    out: dict[str, int] = {}
    for key, value in raw.items():
        skill = str(key)
        if skill not in ALLOCATABLE_SKILLS:
            continue
        try:
            points = int(value)  # type: ignore[arg-type]
        except (TypeError, ValueError):
            continue
        if points > 0:
            out[skill] = min(points, MAX_POINTS_PER_SKILL)
    return out


def validate_skill_spend(
    state: AllocationState,
    allocations: Mapping[str, int],
) -> tuple[AllocationState, int]:
    """
    Aplica gasto de skill points.

    allocations: skill -> pontos a adicionar agora (positivos).
    Retorna (novo_estado, pontos_gastos).
    """
    if not allocations:
        raise ValueError("allocations não pode ser vazio")

    total_spend = 0
    new_skills = dict(state.skills)
    for skill, raw_points in allocations.items():
        if skill not in ALLOCATABLE_SKILLS:
            raise ValueError(f"skill inválida: {skill}")
        points = int(raw_points)
        if points <= 0:
            raise ValueError(f"pontos para {skill} devem ser positivos")
        current = int(new_skills.get(skill, 0))
        if current + points > MAX_POINTS_PER_SKILL:
            raise ValueError(f"{skill} excederia o máximo de {MAX_POINTS_PER_SKILL}")
        new_skills[skill] = current + points
        total_spend += points

    if total_spend > state.unspent_skill_points:
        raise ValueError("skill points insuficientes")

    total_invested = sum(new_skills.values())
    if total_invested > MAX_TOTAL_SKILL_INVESTMENT:
        raise ValueError(f"investimento total de skills excede {MAX_TOTAL_SKILL_INVESTMENT}")

    return (
        AllocationState(
            unspent_skill_points=state.unspent_skill_points - total_spend,
            unspent_perk_points=state.unspent_perk_points,
            unspent_vital_choices=state.unspent_vital_choices,
            health_bonus=state.health_bonus,
            magicka_bonus=state.magicka_bonus,
            stamina_bonus=state.stamina_bonus,
            skills=new_skills,
            perk_points_applied=state.perk_points_applied,
        ),
        total_spend,
    )


def validate_vital_choice(state: AllocationState, vital: VitalStat | str) -> AllocationState:
    if state.unspent_vital_choices < 1:
        raise ValueError("sem escolhas de vital pendentes")
    vital_enum = VitalStat(vital) if not isinstance(vital, VitalStat) else vital
    health = state.health_bonus
    magicka = state.magicka_bonus
    stamina = state.stamina_bonus
    if vital_enum is VitalStat.HEALTH:
        health += VITAL_BONUS_AMOUNT
    elif vital_enum is VitalStat.MAGICKA:
        magicka += VITAL_BONUS_AMOUNT
    else:
        stamina += VITAL_BONUS_AMOUNT
    return AllocationState(
        unspent_skill_points=state.unspent_skill_points,
        unspent_perk_points=state.unspent_perk_points,
        unspent_vital_choices=state.unspent_vital_choices - 1,
        health_bonus=health,
        magicka_bonus=magicka,
        stamina_bonus=stamina,
        skills=dict(state.skills),
        perk_points_applied=state.perk_points_applied,
    )


def mark_perk_points_applied(state: AllocationState, applied_delta: int) -> AllocationState:
    """Marca perk points já injetados no cliente via addPerkPoints (delta >= 0)."""
    if applied_delta < 0:
        raise ValueError("applied_delta não pode ser negativo")
    available = state.unspent_perk_points
    if applied_delta > available:
        raise ValueError("não há perk points suficientes para marcar como aplicados")
    return AllocationState(
        unspent_skill_points=state.unspent_skill_points,
        unspent_perk_points=state.unspent_perk_points - applied_delta,
        unspent_vital_choices=state.unspent_vital_choices,
        health_bonus=state.health_bonus,
        magicka_bonus=state.magicka_bonus,
        stamina_bonus=state.stamina_bonus,
        skills=dict(state.skills),
        perk_points_applied=state.perk_points_applied + applied_delta,
    )
