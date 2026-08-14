"""Schemas HTTP do Trade System."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field


class TradeCreateRequest(BaseModel):
    targetCharacterId: UUID
    idempotencyKey: str | None = None


class TradeItemMutationRequest(BaseModel):
    itemId: str = Field(min_length=1, max_length=160)
    quantity: int = Field(ge=1, le=100_000)
    revision: int = Field(ge=1)


class TradeItemRemoveRequest(BaseModel):
    itemId: str = Field(min_length=1, max_length=160)
    quantity: int | None = Field(default=None, ge=1, le=100_000)
    revision: int = Field(ge=1)


class TradeConfirmRequest(BaseModel):
    revision: int = Field(ge=1)


class TradeOfferItemOut(BaseModel):
    itemId: str
    quantity: int
    baseId: int | None = None
    displayName: str | None = None
    stackable: bool | None = None
    isGold: bool | None = None
    weight: float | None = None
    baseValue: int | None = None


class TradeSnapshotResponse(BaseModel):
    sessionId: str
    state: str
    revision: int
    characterAId: str
    characterBId: str
    viewerCharacterId: str | None = None
    expiresAt: str | None = None
    settlementId: str | None = None
    inventoryTransactionId: str | None = None
    cancelReason: str | None = None
    me: dict[str, Any] | None = None
    otherPlayer: dict[str, Any] | None = None
    myOffer: list[dict[str, Any]]
    theirOffer: list[dict[str, Any]]
    myConfirmed: bool
    theirConfirmed: bool
    myConfirmedRevision: int | None = None
    theirConfirmedRevision: int | None = None
    myInventory: list[dict[str, Any]] | None = None
    goldItemId: str | None = None
    projections: dict[str, Any] | None = None
    pendingSyncCharacterIds: list[str] | None = None
    idempotentReplay: bool | None = None
    staleRevision: bool | None = None


class GameTradeCreateRequest(BaseModel):
    characterId: UUID
    targetCharacterId: UUID
    idempotencyKey: str | None = None


class GameTradeActionRequest(BaseModel):
    characterId: UUID


class GameTradeItemRequest(BaseModel):
    characterId: UUID
    itemId: str = Field(min_length=1, max_length=160)
    quantity: int = Field(ge=1, le=100_000)
    revision: int = Field(ge=1)


class GameTradeItemRemoveRequest(BaseModel):
    characterId: UUID
    itemId: str = Field(min_length=1, max_length=160)
    quantity: int | None = Field(default=None, ge=1, le=100_000)
    revision: int = Field(ge=1)


class GameTradeConfirmRequest(BaseModel):
    characterId: UUID
    revision: int = Field(ge=1)


class GameTradeDisconnectRequest(BaseModel):
    characterId: UUID | None = None
    profileId: int | None = None
