"""Regras puras de progressão: level a partir de XP total acumulado."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Sequence


@dataclass(frozen=True, slots=True)
class LevelThreshold:
    level: int
    xp_required: int


@dataclass(frozen=True, slots=True)
class ProgressionSnapshot:
    level: int
    xp: int
    current_level_xp: int
    next_level_xp: int | None
    xp_into_level: int
    xp_required_for_next: int | None
    max_level: int
    is_max_level: bool


def build_default_level_table(max_level: int = 100) -> list[LevelThreshold]:
    """
    Curva inicial configurável (seed).

    delta para atingir nível n (n>=2) = 500 * n
    xp_required(n) = 250*n*(n+1) - 500  (n>=2); nível 1 = 0
    """
    if max_level < 1:
        raise ValueError("max_level must be >= 1")
    rows = [LevelThreshold(level=1, xp_required=0)]
    for level in range(2, max_level + 1):
        xp_required = 250 * level * (level + 1) - 500
        rows.append(LevelThreshold(level=level, xp_required=xp_required))
    return rows


def calculate_level(total_xp: int, thresholds: Sequence[LevelThreshold]) -> int:
    if total_xp < 0:
        raise ValueError("total_xp cannot be negative")
    if not thresholds:
        raise ValueError("thresholds cannot be empty")
    ordered = sorted(thresholds, key=lambda t: t.level)
    current = ordered[0].level
    for row in ordered:
        if total_xp >= row.xp_required:
            current = row.level
        else:
            break
    return current


def get_threshold_for_level(level: int, thresholds: Sequence[LevelThreshold]) -> LevelThreshold:
    for row in thresholds:
        if row.level == level:
            return row
    raise LookupError(f"level {level} not configured")


def get_next_level_progression(total_xp: int, thresholds: Sequence[LevelThreshold]) -> ProgressionSnapshot:
    ordered = sorted(thresholds, key=lambda t: t.level)
    if not ordered:
        raise ValueError("thresholds cannot be empty")
    xp = max(0, int(total_xp))
    level = calculate_level(xp, ordered)
    current = get_threshold_for_level(level, ordered)
    max_level = ordered[-1].level
    is_max = level >= max_level
    if is_max:
        return ProgressionSnapshot(
            level=level,
            xp=xp,
            current_level_xp=current.xp_required,
            next_level_xp=None,
            xp_into_level=xp - current.xp_required,
            xp_required_for_next=None,
            max_level=max_level,
            is_max_level=True,
        )
    nxt = get_threshold_for_level(level + 1, ordered)
    into = xp - current.xp_required
    required = nxt.xp_required - current.xp_required
    return ProgressionSnapshot(
        level=level,
        xp=xp,
        current_level_xp=current.xp_required,
        next_level_xp=nxt.xp_required,
        xp_into_level=into,
        xp_required_for_next=required,
        max_level=max_level,
        is_max_level=False,
    )


def xp_for_level(level: int, thresholds: Sequence[LevelThreshold]) -> int:
    """XP mínimo acumulado para o nível solicitado (fonte de verdade do set-level)."""
    return get_threshold_for_level(level, thresholds).xp_required
