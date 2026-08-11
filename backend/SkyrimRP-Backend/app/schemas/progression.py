"""Schemas HTTP do Progression Service."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.domain.progression.allocation import ALLOCATABLE_SKILLS, VitalStat


class AllocationResponse(BaseModel):
    unspentSkillPoints: int = 0
    unspentPerkPoints: int = 0
    unspentVitalChoices: int = 0
    healthBonus: int = 0
    magickaBonus: int = 0
    staminaBonus: int = 0
    skills: dict[str, int] = Field(default_factory=dict)
    perkPointsApplied: int = 0
    allocatableSkills: list[str] = Field(default_factory=lambda: sorted(ALLOCATABLE_SKILLS))
    vitalBonusAmount: int = 10


class ProgressionResponse(BaseModel):
    characterId: UUID
    level: int
    xp: int
    currentLevelXp: int
    nextLevelXp: int | None = None
    xpIntoLevel: int
    xpRequiredForNext: int | None = None
    maxLevel: int | None = None
    isMaxLevel: bool = False
    allocation: AllocationResponse | None = None


class XpGrantRequest(BaseModel):
    amount: int = Field(..., description="Positivo para conceder; use endpoint de remove para retirar")
    reason: str = Field(..., min_length=1, max_length=500)
    idempotencyKey: str | None = Field(default=None, max_length=160)
    sourceId: str | None = Field(default=None, max_length=128)
    metadata: dict[str, Any] | None = None


class XpRemoveRequest(BaseModel):
    amount: int = Field(..., gt=0, le=10_000_000)
    reason: str = Field(..., min_length=1, max_length=500)
    idempotencyKey: str | None = Field(default=None, max_length=160)
    metadata: dict[str, Any] | None = None


class SetLevelRequest(BaseModel):
    level: int = Field(..., ge=1)
    reason: str = Field(..., min_length=1, max_length=500)
    idempotencyKey: str | None = Field(default=None, max_length=160)


class AllocateSkillsRequest(BaseModel):
    allocations: dict[str, int] = Field(..., min_length=1)

    @field_validator("allocations")
    @classmethod
    def _validate_allocations(cls, value: dict[str, int]) -> dict[str, int]:
        if not value:
            raise ValueError("allocations não pode ser vazio")
        cleaned: dict[str, int] = {}
        for skill, points in value.items():
            if skill not in ALLOCATABLE_SKILLS:
                raise ValueError(f"skill inválida: {skill}")
            if int(points) <= 0:
                raise ValueError(f"pontos para {skill} devem ser positivos")
            cleaned[skill] = int(points)
        return cleaned


class AllocateVitalRequest(BaseModel):
    vital: VitalStat


class AcknowledgePerkPointsRequest(BaseModel):
    amount: int = Field(..., gt=0, le=100)


class AllocationMutationResponse(BaseModel):
    characterId: UUID
    event: str
    spent: int = 0
    vital: str | None = None
    allocation: AllocationResponse
    progression: ProgressionResponse


class XpMutationResponse(BaseModel):
    characterId: UUID
    transactionId: UUID | None = None
    amount: int
    previousXp: int
    newXp: int
    previousLevel: int
    newLevel: int
    levelsGained: int
    levelUp: bool
    levelDown: bool
    idempotentReplay: bool = False
    progression: ProgressionResponse
    events: list[str] = Field(default_factory=list)


class XpHistoryItem(BaseModel):
    id: UUID
    characterId: UUID
    amount: int
    source: str
    sourceId: str | None = None
    reason: str | None = None
    idempotencyKey: str
    previousXp: int
    newXp: int
    previousLevel: int
    newLevel: int
    metadata: dict[str, Any] | None = None
    createdAt: datetime


class XpHistoryResponse(BaseModel):
    characterId: UUID
    items: list[XpHistoryItem]
    limit: int
    offset: int
