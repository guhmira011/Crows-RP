"""Domínio de progressão autoritativa (XP / Crows Level)."""

from __future__ import annotations

from app.domain.progression.allocation import (
    ALLOCATABLE_SKILLS,
    AllocationState,
    VitalStat,
)
from app.domain.progression.enums import ProgressionEventType, XpSource
from app.domain.progression.rules import (
    LevelThreshold,
    ProgressionSnapshot,
    build_default_level_table,
    calculate_level,
    get_next_level_progression,
    xp_for_level,
)

__all__ = [
    "ALLOCATABLE_SKILLS",
    "AllocationState",
    "LevelThreshold",
    "ProgressionEventType",
    "ProgressionSnapshot",
    "VitalStat",
    "XpSource",
    "build_default_level_table",
    "calculate_level",
    "get_next_level_progression",
    "xp_for_level",
]
