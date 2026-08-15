from __future__ import annotations

from enum import Enum
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

ADMIN_PROTOCOL_VERSION = 1


class AdminActionCode(str, Enum):
    PLAYERS_READ = "PLAYERS_READ"
    SPECTATE_START = "SPECTATE_START"
    SPECTATE_STOP = "SPECTATE_STOP"
    NOCLIP_ENABLE = "NOCLIP_ENABLE"
    NOCLIP_DISABLE = "NOCLIP_DISABLE"
    TELEPORT_TO = "TELEPORT_TO"
    TELEPORT_COORDINATES = "TELEPORT_COORDINATES"
    TELEPORT_BACK = "TELEPORT_BACK"
    BRING = "BRING"
    FREEZE = "FREEZE"
    UNFREEZE = "UNFREEZE"
    HEAL = "HEAL"
    REVIVE = "REVIVE"
    KILL = "KILL"
    PUNISHMENTS_READ = "PUNISHMENTS_READ"
    WARN = "WARN"
    KICK = "KICK"
    TEMP_BAN = "TEMP_BAN"
    PERMANENT_BAN = "PERMANENT_BAN"
    UNBAN = "UNBAN"
    INVENTORY_VIEW = "INVENTORY_VIEW"
    INVENTORY_TARGETS = "INVENTORY_TARGETS"
    INVENTORY_CATALOG = "INVENTORY_CATALOG"
    INVENTORY_GRANT = "INVENTORY_GRANT"
    INVENTORY_REMOVE = "INVENTORY_REMOVE"
    ECONOMY_READ = "ECONOMY_READ"
    ECONOMY_TARGETS = "ECONOMY_TARGETS"
    ECONOMY_CREDIT = "ECONOMY_CREDIT"
    ECONOMY_DEBIT = "ECONOMY_DEBIT"
    LOGS_READ = "LOGS_READ"


class InternalAdminAuthorizeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: int
    requestId: str = Field(min_length=8, max_length=128)
    idempotencyKey: str | None = Field(default=None, min_length=8, max_length=128)
    action: AdminActionCode
    serverId: str = Field(min_length=1, max_length=128)
    gameSessionId: str = Field(min_length=1, max_length=128)
    actorProfileId: int = Field(gt=0)
    actorCharacterId: UUID
    targetCharacterId: UUID | None = None


class InternalAdminAuthorizeResponse(BaseModel):
    version: int = ADMIN_PROTOCOL_VERSION
    requestId: str
    authorized: bool
    actorAccountId: UUID
    actorCharacterId: UUID
    permission: str
    permissions: list[str]
    roles: list[str]
    priority: int


class InternalAdminExecutionRequest(InternalAdminAuthorizeRequest):
    success: bool
    errorCode: str | None = Field(default=None, max_length=64)
    metadata: dict[str, Any] = Field(default_factory=dict)


class InternalAdminExecutionResponse(BaseModel):
    version: int = ADMIN_PROTOCOL_VERSION
    requestId: str
    success: bool
    idempotentReplay: bool = False


class AdminRealtimeEventOut(BaseModel):
    version: int = ADMIN_PROTOCOL_VERSION
    eventId: str
    serverId: str
    sequence: int
    eventType: str
    createdAt: str
    payload: dict[str, Any]


class InternalAdminRealtimePublishRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: int
    serverId: str = Field(min_length=1, max_length=128)
    eventType: str = Field(min_length=1, max_length=64)
    payload: dict[str, Any]


class InternalAdminSequenceResponse(BaseModel):
    version: int = ADMIN_PROTOCOL_VERSION
    serverId: str
    sequence: int = Field(ge=0)


class InternalAdminModerationActionRequest(InternalAdminAuthorizeRequest):
    reason: str = Field(min_length=3, max_length=2000)
    category: str | None = Field(default=None, max_length=64)
    internalNote: str | None = Field(default=None, max_length=4000)
    durationMinutes: int | None = Field(default=None, ge=1, le=43_200)
    punishmentId: UUID | None = None
    elevationPassword: str | None = Field(default=None, min_length=1, max_length=128)
    confirmation: str | None = Field(default=None, max_length=64)


class InternalAdminModerationActionResponse(BaseModel):
    version: int = ADMIN_PROTOCOL_VERSION
    requestId: str
    success: bool
    idempotentReplay: bool = False
    punishmentId: UUID
    punishmentType: str
    status: str
    targetCharacterId: UUID
    eventSequence: int | None = None
    requiresKickConfirmation: bool = False


class AdminModerationTargetOut(BaseModel):
    characterId: UUID
    displayName: str
    publicId: str
    isStaff: bool
    roles: list[str]
    activePunishment: dict[str, Any] | None = None
    historyCounts: dict[str, int]
    lastPunishmentAt: str | None = None
    lastKnownLocation: str | None = None


class InternalAdminModerationSnapshotResponse(BaseModel):
    version: int = ADMIN_PROTOCOL_VERSION
    requestId: str
    targets: list[AdminModerationTargetOut]


class AdminInventoryItemOut(BaseModel):
    baseId: int
    displayName: str
    quantity: int = Field(ge=0)
    itemType: str | None = None
    weight: float | None = None
    baseValue: int | None = None
    pluginName: str | None = None
    editorId: str | None = None
    formIdHex: str
    equipped: bool = False
    unknown: bool = False
    adminOnly: bool = False


class AdminInventorySnapshotOut(BaseModel):
    characterId: UUID
    displayName: str
    online: bool
    revision: int = Field(ge=0)
    source: str
    capturedAt: str | None = None
    items: list[AdminInventoryItemOut]
    pendingCommands: int = 0
    requiresReconciliation: bool = False
    canDetectItemEvents: bool = False


class InternalAdminInventorySnapshotResponse(BaseModel):
    version: int = ADMIN_PROTOCOL_VERSION
    requestId: str
    snapshot: AdminInventorySnapshotOut


class AdminInventoryCatalogItemOut(BaseModel):
    baseId: int
    displayName: str
    itemType: str | None = None
    weight: float | None = None
    baseValue: int | None = None
    pluginName: str | None = None
    editorId: str | None = None
    adminOnly: bool = False


class InternalAdminInventoryCatalogResponse(BaseModel):
    version: int = ADMIN_PROTOCOL_VERSION
    requestId: str
    items: list[AdminInventoryCatalogItemOut]


class InternalAdminInventoryActionRequest(InternalAdminAuthorizeRequest):
    baseId: int = Field(ge=1, le=0xFFFFFFFF)
    quantity: int = Field(ge=1, le=100_000)
    reason: str = Field(min_length=3, max_length=500)


class InternalAdminInventoryActionResponse(BaseModel):
    version: int = ADMIN_PROTOCOL_VERSION
    requestId: str
    success: bool
    idempotentReplay: bool = False
    transactionId: UUID
    status: str
    targetCharacterId: UUID
    baseId: int
    previousQuantity: int | None = None
    currentQuantity: int | None = None
    commandId: UUID | None = None
    commandStatus: str | None = None
    eventSequence: int | None = None


class InternalAdminEconomyReadRequest(InternalAdminAuthorizeRequest):
    periodDays: int = Field(default=1, ge=1, le=30)
    page: int = Field(default=1, ge=1)
    pageSize: int = Field(default=20, ge=1, le=100)
    query: str | None = Field(default=None, max_length=120)
    status: str = Field(default="ALL", pattern="^(ALL|ONLINE|OFFLINE)$")
    onlineCharacterIds: list[UUID] = Field(default_factory=list, max_length=1000)


class InternalAdminEconomyActionRequest(InternalAdminAuthorizeRequest):
    amount: int = Field(gt=0, le=9_000_000_000_000_000)
    reason: str = Field(min_length=3, max_length=500)
    elevationPassword: str | None = Field(default=None, min_length=1, max_length=128)


class InternalAdminEconomyActionResponse(BaseModel):
    version: int = ADMIN_PROTOCOL_VERSION
    requestId: str
    success: bool
    idempotentReplay: bool = False
    transactionId: UUID
    targetCharacterId: UUID
    transactionType: str
    amount: int
    balanceBefore: int
    balanceAfter: int
    eventSequence: int | None = None


class InternalAdminEconomySnapshotResponse(BaseModel):
    version: int = ADMIN_PROTOCOL_VERSION
    requestId: str
    periodDays: int
    indicators: dict[str, Any]
    ranking: list[dict[str, Any]]
    characters: list[dict[str, Any]]
    charactersTotal: int
    rankingTotal: int
    page: int
    pageSize: int
    sources: list[dict[str, Any]]
    recentActivity: list[dict[str, Any]]


class InternalEconomyBalanceResponse(BaseModel):
    characterId: UUID
    currency: str
    balance: int = Field(ge=0)
    revision: int = Field(ge=0)


class InternalAdminLogsRequest(InternalAdminAuthorizeRequest):
    categories: list[str] = Field(default_factory=list, max_length=20)
    player: str | None = Field(default=None, max_length=100)
    location: str | None = Field(default=None, max_length=120)
    severity: str | None = Field(default=None, pattern="^(INFO|NOTICE|WARNING|ERROR)$")
    periodMinutes: int = Field(default=60, ge=1, le=43_200)
    page: int = Field(default=1, ge=1)
    pageSize: int = Field(default=50, ge=1, le=100)


class InternalAdminLogsResponse(BaseModel):
    version: int = ADMIN_PROTOCOL_VERSION
    requestId: str
    events: list[dict[str, Any]]
    total: int
    page: int
    pageSize: int
    eventsPerMinute: int
    generatedAt: str
    availableCategories: list[str]
