from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class RegisterRequest(BaseModel):
    username: str = Field(min_length=3, max_length=64)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class RegisterResponse(BaseModel):
    id: UUID
    username: str
    status: str


class LoginRequest(BaseModel):
    login: str = Field(min_length=1, max_length=255)
    password: str = Field(min_length=1, max_length=128)


class AccountBrief(BaseModel):
    id: UUID
    username: str


class LoginResponse(BaseModel):
    accessToken: str
    expiresIn: int
    refreshToken: str
    account: AccountBrief


class RefreshRequest(BaseModel):
    refreshToken: str


class LogoutRequest(BaseModel):
    refreshToken: str


class MeResponse(BaseModel):
    id: UUID
    username: str
    status: str
    createdAt: datetime

    model_config = ConfigDict(populate_by_name=True)


class CharacterCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=32)
    slotNumber: int = Field(ge=1, le=3)


class CharacterSummary(BaseModel):
    id: UUID
    slotNumber: int
    name: str
    status: str
    lastPlayedAt: datetime | None = None


class GameTicketResponse(BaseModel):
    ticket: str
    expiresAt: datetime
    server: dict[str, str | int]


class TicketConsumeRequest(BaseModel):
    ticket: str
    serverId: str


class TicketConsumeResponse(BaseModel):
    valid: bool
    accountId: UUID
    characterId: UUID
    username: str


class ProfileAllocateRequest(BaseModel):
    characterId: UUID


class ProfileAllocateResponse(BaseModel):
    profileId: int


class ProfileLookupResponse(BaseModel):
    accountId: UUID
    characterId: UUID
    characterName: str
    status: str


class MasterSessionResponse(BaseModel):
    user: dict


class MasterHeartbeatRequest(BaseModel):
    name: str | None = None
    maxPlayers: int | None = None
    online: int | None = None


class ServerStatusResponse(BaseModel):
    serverId: str
    online: bool
    players: int | None = None
    maxPlayers: int | None = None
    name: str | None = None


class ErrorBody(BaseModel):
    code: str
    message: str


class ErrorResponse(BaseModel):
    error: ErrorBody
