from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field


class MeAccount(BaseModel):
    id: UUID
    username: str
    status: str
    createdAt: datetime | None = None


class MeFullResponse(BaseModel):
    account: MeAccount
    roles: list[str]
    permissions: list[str]


class ElevationRequest(BaseModel):
    password: str = Field(min_length=1, max_length=128)


class ElevationResponse(BaseModel):
    elevationToken: str
    expiresIn: int


class AdminUserListItem(BaseModel):
    id: UUID
    username: str
    email: str | None = None
    status: str
    roles: list[str]
    lastLoginAt: datetime | None = None
    characterCount: int = 0
    activePunishment: str | None = None


class PaginatedUsers(BaseModel):
    items: list[AdminUserListItem]
    page: int
    pageSize: int
    total: int


class AssignRoleRequest(BaseModel):
    roleCode: str
    reason: str | None = None


class CreatePunishmentRequest(BaseModel):
    type: str
    reason: str = Field(min_length=3, max_length=2000)
    internalNote: str | None = None
    evidenceReference: str | None = None
    expiresAt: datetime | None = None
    characterId: UUID | None = None


class RevokePunishmentRequest(BaseModel):
    reason: str | None = None


class PunishmentOut(BaseModel):
    id: UUID
    accountId: UUID
    type: str
    status: str
    reason: str
    internalNote: str | None = None
    startsAt: datetime
    expiresAt: datetime | None = None
    createdAt: datetime


class RoleOut(BaseModel):
    id: UUID
    code: str
    name: str
    priority: int
    description: str | None = None


class PermissionOut(BaseModel):
    id: UUID
    code: str
    name: str
    description: str | None = None


class AccountRoleOut(BaseModel):
    id: UUID
    roleId: UUID
    roleCode: str
    createdAt: datetime
    expiresAt: datetime | None = None
    revokedAt: datetime | None = None


class AdminActionOut(BaseModel):
    id: UUID
    actorAccountId: UUID
    targetAccountId: UUID | None
    actionType: str
    requiredPermission: str | None
    reason: str | None
    result: str
    correlationId: str | None
    createdAt: datetime


class PaginatedAudit(BaseModel):
    items: list[AdminActionOut]
    page: int
    pageSize: int
    total: int


class CharacterAdminOut(BaseModel):
    id: UUID
    accountId: UUID
    name: str
    status: str
    slotNumber: int
    lastPlayedAt: datetime | None = None
    accountUsername: str | None = None


class PaginatedCharacters(BaseModel):
    items: list[CharacterAdminOut]
    page: int
    pageSize: int
    total: int


class SessionAdminOut(BaseModel):
    id: UUID
    status: str
    createdAt: datetime
    expiresAt: datetime
    lastSeenAt: datetime | None = None
    accountId: UUID | None = None
    accountUsername: str | None = None


class ReportOut(BaseModel):
    id: UUID
    reporterAccountId: UUID
    targetAccountId: UUID | None = None
    status: str
    reason: str
    details: str | None = None
    createdAt: datetime
    updatedAt: datetime | None = None


class PaginatedReports(BaseModel):
    items: list[ReportOut]
    page: int
    pageSize: int
    total: int


class CreateReportRequest(BaseModel):
    targetAccountId: UUID | None = None
    reason: str = Field(min_length=3, max_length=2000)
    details: str | None = None


class UpdateReportRequest(BaseModel):
    status: str
    details: str | None = None


class DisconnectRequest(BaseModel):
    accountId: UUID | None = None
    characterId: UUID | None = None


class ItemCatalogEntry(BaseModel):
    id: str
    baseId: int
    name: str
    category: str
    plugin: str | None = None
    editorId: str | None = None
    canonicalId: str | None = None
    recordType: str | None = None
    enabled: bool | None = None
    discovered: bool | None = None
    tradeable: bool | None = None
    weight: float | None = None
    baseValue: int | None = None


class GiveItemRequest(BaseModel):
    characterId: UUID
    baseId: int = Field(ge=1, le=0xFFFFFFFF)
    count: int = Field(ge=1, le=100_000)
    reason: str | None = Field(default=None, max_length=500)


class GiveItemResponse(BaseModel):
    queued: bool
    commandId: str
    characterId: UUID
    profileId: int | None = None
    baseId: int
    count: int
    note: str | None = None
