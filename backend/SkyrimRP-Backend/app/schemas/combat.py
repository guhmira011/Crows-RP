"""Schemas de combate / XP de mobs (Crows + vanilla)."""

from __future__ import annotations

from uuid import UUID

from pydantic import BaseModel, Field


class CombatSpawnRegisterRequest(BaseModel):
    spawnId: str = Field(..., min_length=1, max_length=160)
    templateId: str | None = Field(default=None, max_length=64)
    level: int = Field(1, ge=1, le=100)
    encounterId: str | None = Field(default=None, max_length=128)
    zoneId: str | None = Field(default=None, max_length=128)
    baseFormDesc: str | None = Field(default=None, max_length=128)
    referenceFormDesc: str | None = Field(default=None, max_length=128)
    cellDesc: str | None = Field(default=None, max_length=128)


class CombatKillRequest(BaseModel):
    """Gamemode reporta kill — NUNCA envia amount de XP."""

    spawnId: str = Field(..., min_length=1, max_length=160)
    killerCharacterId: UUID
    templateId: str | None = Field(default=None, max_length=64)
    monsterLevel: int | None = Field(default=None, ge=1, le=100)
    encounterId: str | None = Field(default=None, max_length=128)
    baseFormDesc: str | None = Field(default=None, max_length=128)
    referenceFormDesc: str | None = Field(default=None, max_length=128)
    cellDesc: str | None = Field(default=None, max_length=128)
    killerActorFormId: int | None = Field(default=None, ge=0)


class CombatKillResponse(BaseModel):
    awarded: bool
    idempotentReplay: bool
    spawnId: str
    templateId: str | None = None
    amount: int
    sourceRule: str | None = None
    previousXp: int | None = None
    newXp: int | None = None
    previousLevel: int | None = None
    newLevel: int | None = None
    levelUp: bool = False
    reason: str | None = None


class CombatXpRewardOut(BaseModel):
    templateId: str
    displayName: str | None = None
    baseFormDesc: str | None = None
    baseXp: int
    xpPerLevel: int
    enabled: bool = True
