"""Schemas do Party System."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field


class PartyInviteRequest(BaseModel):
    targetCharacterId: UUID | None = None
    idempotencyKey: str | None = Field(default=None, max_length=128)


class GamePartyInviteRequest(BaseModel):
    characterId: UUID
    targetCharacterId: UUID
    idempotencyKey: str | None = Field(default=None, max_length=128)


class GamePartyActionRequest(BaseModel):
    characterId: UUID


class GamePartyMemberActionRequest(BaseModel):
    characterId: UUID
    targetCharacterId: UUID


class GamePartyPresenceRequest(BaseModel):
    characterId: UUID
    cellDesc: str | None = Field(default=None, max_length=128)


class PartyInviteView(BaseModel):
    inviteId: UUID
    inviterCharacterId: UUID
    inviterName: str
    invitedCharacterId: UUID
    expiresAt: datetime
    status: str


class PartyMemberView(BaseModel):
    characterId: UUID
    displayName: str
    role: str
    online: bool
    joinedAt: datetime


class PartySnapshotResponse(BaseModel):
    partyId: UUID | None = None
    leaderCharacterId: UUID | None = None
    status: str | None = None
    members: list[PartyMemberView] = Field(default_factory=list)
    pendingInvite: PartyInviteView | None = None
    viewerCharacterId: UUID


class PartyAreMembersResponse(BaseModel):
    sameParty: bool
    partyId: UUID | None = None
