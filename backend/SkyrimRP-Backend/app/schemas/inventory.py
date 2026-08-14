"""Schemas HTTP do Inventory Service."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field


class InventoryCapabilitiesOut(BaseModel):
    canListInventory: bool
    canGetItemCount: bool
    canAddItem: bool
    canRemoveItem: bool
    canUpdateItemInstance: bool
    canDetectEquipped: bool
    canDetectItemEvents: bool
    canQueryOffline: bool
    notes: list[str] = Field(default_factory=list)


class InventoryItemOut(BaseModel):
    baseId: int
    quantity: int
    displayName: str
    pluginName: str | None = None
    editorId: str | None = None
    instanceId: str | None = None
    itemType: str | None = None
    worn: bool = False
    wornLeft: bool = False
    equipped: bool = False
    health: float | None = None
    enchantmentId: int | None = None
    unknown: bool = False
    formIdHex: str
    metadata: dict[str, Any] = Field(default_factory=dict)


class CharacterInventoryResponse(BaseModel):
    characterId: UUID
    characterName: str | None = None
    accountId: UUID | None = None
    profileId: int | None = None
    online: bool
    revision: int
    source: str
    capturedAt: datetime | None = None
    actorId: int | None = None
    items: list[InventoryItemOut]
    capabilities: InventoryCapabilitiesOut | None = None
    note: str | None = None
    # Fase 3
    sourceApi: str | None = None
    isStale: bool = False
    neverSynced: bool = False
    totalEntries: int | None = None
    pendingCommands: int = 0
    requiresReconciliation: bool = False
    limit: int | None = None
    offset: int | None = None


class InventoryQueryRequestOut(BaseModel):
    requestId: str
    profileId: int
    characterId: str | None = None


class PendingInventoryQueriesResponse(BaseModel):
    requests: list[InventoryQueryRequestOut]


class InventoryQueryResultEntry(BaseModel):
    baseId: int
    count: int = Field(ge=1)
    worn: bool = False
    wornLeft: bool = False
    health: float | None = None
    enchantmentId: int | None = None
    name: str | None = None


class InventoryQueryResultBody(BaseModel):
    requestId: str
    profileId: int
    actorId: int | None = None
    online: bool = True
    entries: list[dict[str, Any]] = Field(default_factory=list)
    error: str | None = None
    errorMessage: str | None = None


class InventoryItemRefIn(BaseModel):
    baseId: int = Field(ge=1, le=0xFFFFFFFF)
    pluginName: str | None = Field(default=None, max_length=128)
    editorId: str | None = Field(default=None, max_length=128)


class InventoryMutateRequest(BaseModel):
    item: InventoryItemRefIn
    quantity: int = Field(ge=1, le=100_000)
    reason: str = Field(min_length=3, max_length=500)
    idempotencyKey: str = Field(min_length=8, max_length=128)


class InventoryMutateResultOut(BaseModel):
    baseId: int | None = None
    previousQuantity: int | None = None
    currentQuantity: int | None = None


class InventoryMutationResponse(BaseModel):
    transactionId: UUID
    status: str
    characterOnline: bool
    previousRevision: int | None = None
    currentRevision: int | None = None
    commandId: UUID | None = None
    commandStatus: str | None = None
    correlationId: str | None = None
    idempotentReplay: bool = False
    errorCode: str | None = None
    errorMessage: str | None = None
    result: InventoryMutateResultOut | None = None
    note: str | None = None


class InventoryTransactionOut(BaseModel):
    id: UUID
    transactionType: str
    status: str
    sourceCharacterId: UUID | None = None
    targetCharacterId: UUID | None = None
    createdByType: str
    createdById: str | None = None
    idempotencyKey: str
    correlationId: str
    reason: str | None = None
    errorCode: str | None = None
    errorMessage: str | None = None
    metadata: dict[str, Any] | None = None
    createdAt: datetime | None = None
    updatedAt: datetime | None = None
    appliedAt: datetime | None = None


class InventoryCommandOut(BaseModel):
    id: UUID
    characterId: UUID
    transactionId: UUID | None = None
    status: str
    attempts: int
    maxAttempts: int
    nextAttemptAt: datetime | None = None
    lastErrorCode: str | None = None
    lastErrorMessage: str | None = None
    payload: dict[str, Any]
    createdAt: datetime | None = None
    appliedAt: datetime | None = None


class InventoryMutateCommandOut(BaseModel):
    commandId: str
    transactionId: str | None = None
    characterId: str | None = None
    profileId: int
    operation: str
    item: dict[str, Any]
    quantity: int
    allowRemoveEquipped: bool = False
    expected: dict[str, Any] = Field(default_factory=dict)
    correlationId: str | None = None
    entries: list[dict[str, Any]] | None = None


class PendingInventoryMutationsResponse(BaseModel):
    commands: list[InventoryMutateCommandOut]


class InventoryMutateResultBody(BaseModel):
    commandId: str
    transactionId: str | None = None
    status: str
    characterOnline: bool = True
    beforeQuantity: int | None = None
    afterQuantity: int | None = None
    inventory: dict[str, Any] | None = None
    actorId: int | None = None
    errorCode: str | None = None
    errorMessage: str | None = None
    correlationId: str | None = None


class CharacterInventoryReadyRequest(BaseModel):
    profileId: int
    characterId: UUID | None = None
    actorId: int | None = None


class EnsureInventoryProjectionRequest(BaseModel):
    """Reprojeta inventário autoritativo → runtime/cliente (online)."""

    profileId: int | None = None
    characterId: UUID | None = None
    actorId: int | None = None
    source: str | None = Field(default=None, max_length=64)
    forceDirty: bool | None = None


class ContainerTakeRequest(BaseModel):
    profileId: int | None = None
    characterId: UUID | None = None
    containerId: str | int
    dungeonId: str
    generation: int
    dungeonState: str | None = None
    baseId: int | None = None
    pluginName: str | None = None
    formDesc: str | None = None
    count: int = Field(ge=1, le=100_000)
    idempotencyKey: str = Field(min_length=8, max_length=256)


class DungeonRewardRegisterRequest(BaseModel):
    dungeonId: str
    generation: int
    lootSeed: int | None = None
    idempotencyKey: str = Field(min_length=8, max_length=256)
    containers: list[dict[str, Any]] = Field(default_factory=list)

class InventorySearchCharacterOut(BaseModel):
    characterId: UUID
    characterName: str
    accountId: UUID
    accountName: str
    profileId: int | None = None
    online: bool = False
    actorId: int | None = None
    lastSeenAt: datetime | None = None


class InventorySearchResponse(BaseModel):
    items: list[InventorySearchCharacterOut]


class InventoryHistoryItemOut(BaseModel):
    transactionId: UUID
    operation: str
    status: str
    item: dict[str, Any]
    requestedQuantity: int | None = None
    beforeQuantity: int | None = None
    afterQuantity: int | None = None
    reason: str | None = None
    createdBy: dict[str, Any]
    createdAt: datetime | None = None
    appliedAt: datetime | None = None
    correlationId: str | None = None
    errorCode: str | None = None
    errorMessage: str | None = None


class InventoryHistoryResponse(BaseModel):
    items: list[InventoryHistoryItemOut]
    total: int


class InventoryAuditEventOut(BaseModel):
    event: str
    action: str
    status: str | None = None
    at: datetime | None = None
    previousQuantity: int | None = None
    currentQuantity: int | None = None
    errorCode: str | None = None
    errorMessage: str | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class InventoryAuditTimelineResponse(BaseModel):
    transactionId: UUID
    events: list[InventoryAuditEventOut]


class CancelCommandRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


class InventoryCommandListItemOut(BaseModel):
    commandId: UUID
    transactionId: UUID | None = None
    operation: str
    status: str
    item: dict[str, Any]
    quantity: int
    attempts: int
    maxAttempts: int
    nextAttemptAt: datetime | None = None
    lastErrorCode: str | None = None
    createdAt: datetime | None = None
    canCancel: bool = False


class InventoryCommandListResponse(BaseModel):
    items: list[InventoryCommandListItemOut]


class ReconcileInspectRequest(BaseModel):
    forceLiveRead: bool = True


class ReconcileResolveRequest(BaseModel):
    resolution: str
    reason: str = Field(min_length=3, max_length=2000)
    idempotencyKey: str = Field(min_length=8, max_length=128)
    transactionId: UUID | None = None
    commandId: UUID | None = None


class ReconciliationItemOut(BaseModel):
    baseId: int
    divergenceType: str
    snapshotQuantity: int | None = None
    liveQuantity: int | None = None
    expectedQuantity: int | None = None
    severity: str
    metadata: dict[str, Any] = Field(default_factory=dict)


class ReconciliationReportOut(BaseModel):
    reconciliationId: UUID
    status: str
    severity: str
    summary: dict[str, int]
    items: list[ReconciliationItemOut]
    uncertainTransactions: list[dict[str, Any]] = Field(default_factory=list)
    liveSource: str | None = None
    snapshotRevision: int | None = None
    liveRevision: int | None = None
    correlationId: str | None = None
