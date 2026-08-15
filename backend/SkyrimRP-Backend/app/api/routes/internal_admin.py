from __future__ import annotations

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
import json
import logging
from datetime import datetime, timezone
from dataclasses import asdict

from app.api.dependencies import (
    get_admin_authorization_service,
    get_admin_realtime_publisher,
    get_admin_moderation_service,
    get_admin_inventory_service,
    get_settings_dep,
    get_economy_service,
    get_admin_logs_service,
    require_service_key,
)
from app.schemas.admin_protocol import (
    InternalAdminAuthorizeRequest,
    InternalAdminAuthorizeResponse,
    InternalAdminExecutionRequest,
    InternalAdminExecutionResponse,
    AdminRealtimeEventOut,
    InternalAdminRealtimePublishRequest,
    InternalAdminSequenceResponse,
    InternalAdminModerationActionRequest,
    InternalAdminModerationActionResponse,
    InternalAdminModerationSnapshotResponse,
    InternalAdminInventoryActionRequest,
    InternalAdminInventoryActionResponse,
    InternalAdminInventoryCatalogResponse,
    InternalAdminInventorySnapshotResponse,
    InternalAdminEconomyReadRequest,
    InternalAdminEconomyActionRequest,
    InternalAdminEconomyActionResponse,
    InternalAdminEconomySnapshotResponse,
    InternalEconomyBalanceResponse,
    InternalAdminLogsRequest,
    InternalAdminLogsResponse,
)
from app.services.admin_authorization import AdminAuthorizationService
from app.services.admin_realtime import AdminRealtimePublisher, AdminRealtimeSubscriber
from app.services.admin_moderation import AdminModerationService
from app.services.admin_inventory import AdminInventoryService
from app.services.economy import EconomyService
from app.services.admin_logs import AdminLogsService
from app.core.config import Settings
from app.core.errors import AppError, SERVER_NOT_AUTHORIZED
from app.database.redis import get_redis

router = APIRouter(
    prefix="/internal/v1/admin",
    tags=["internal-admin"],
    dependencies=[Depends(require_service_key)],
)
logger = logging.getLogger("crows.admin.trace")

GAME_SERVER_REALTIME_EVENTS = frozenset({
    "PLAYER_UPSERT",
    "PLAYER_REMOVE",
    "PERMISSIONS_CHANGED",
    "CONNECTION_STATE",
    "player:kicked",
    "player:banned",
})


@router.post("/authorize", response_model=InternalAdminAuthorizeResponse)
async def authorize_admin_action(
    body: InternalAdminAuthorizeRequest,
    service: AdminAuthorizationService = Depends(get_admin_authorization_service),
):
    return await service.authorize(body)


@router.post("/operations/complete", response_model=InternalAdminExecutionResponse)
async def complete_admin_operation(
    body: InternalAdminExecutionRequest,
    service: AdminAuthorizationService = Depends(get_admin_authorization_service),
):
    return await service.record_execution(body)


@router.post("/moderation/snapshot", response_model=InternalAdminModerationSnapshotResponse)
async def moderation_snapshot(
    body: InternalAdminAuthorizeRequest,
    service: AdminModerationService = Depends(get_admin_moderation_service),
):
    return await service.snapshot(body)


@router.post("/moderation/actions", response_model=InternalAdminModerationActionResponse)
async def moderation_action(
    body: InternalAdminModerationActionRequest,
    service: AdminModerationService = Depends(get_admin_moderation_service),
    settings: Settings = Depends(get_settings_dep),
):
    if settings.admin_trace_enabled and body.action.value == "KICK":
        logger.info(
            "ADMIN REQUEST %s BACKEND_RECEIVED action=KICK targetCharacterId=%s timestamp=%s",
            body.requestId, body.targetCharacterId, datetime.now(timezone.utc).isoformat(),
        )
    try:
        result = await service.execute(body)
    except Exception as error:
        if settings.admin_trace_enabled and body.action.value == "KICK":
            code = error.code if isinstance(error, AppError) else type(error).__name__
            logger.info(
                "ADMIN REQUEST %s BACKEND_AUTHORIZED result=ERROR errorCode=%s timestamp=%s",
                body.requestId, code, datetime.now(timezone.utc).isoformat(),
            )
        raise
    if settings.admin_trace_enabled and body.action.value == "KICK":
        logger.info(
            "ADMIN REQUEST %s BACKEND_AUTHORIZED result=SUCCESS punishmentId=%s timestamp=%s",
            body.requestId, result.punishmentId, datetime.now(timezone.utc).isoformat(),
        )
    return result


@router.post("/inventory/snapshot", response_model=InternalAdminInventorySnapshotResponse)
async def inventory_snapshot(
    body: InternalAdminAuthorizeRequest,
    service: AdminInventoryService = Depends(get_admin_inventory_service),
):
    return await service.snapshot(body)


@router.post("/inventory/catalog", response_model=InternalAdminInventoryCatalogResponse)
async def inventory_catalog(
    body: InternalAdminAuthorizeRequest,
    q: str | None = None,
    limit: int = 50,
    service: AdminInventoryService = Depends(get_admin_inventory_service),
):
    return await service.catalog(body, q, limit)


@router.post("/inventory/actions", response_model=InternalAdminInventoryActionResponse)
async def inventory_action(
    body: InternalAdminInventoryActionRequest,
    service: AdminInventoryService = Depends(get_admin_inventory_service),
):
    return await service.mutate(body)


@router.post("/economy/snapshot", response_model=InternalAdminEconomySnapshotResponse)
async def economy_snapshot(
    body: InternalAdminEconomyReadRequest,
    service: EconomyService = Depends(get_economy_service),
):
    return await service.snapshot(body)


@router.post("/economy/actions", response_model=InternalAdminEconomyActionResponse)
async def economy_action(
    body: InternalAdminEconomyActionRequest,
    service: EconomyService = Depends(get_economy_service),
):
    return await service.mutate(body)


@router.get("/economy/balance/{character_id}", response_model=InternalEconomyBalanceResponse)
async def economy_balance(
    character_id: str,
    service: EconomyService = Depends(get_economy_service),
):
    from uuid import UUID
    balance, revision = await service.get_balance(UUID(character_id))
    return InternalEconomyBalanceResponse(characterId=character_id, currency="GOLD", balance=balance, revision=revision)


@router.post("/logs/snapshot", response_model=InternalAdminLogsResponse)
async def logs_snapshot(
    body: InternalAdminLogsRequest,
    service: AdminLogsService = Depends(get_admin_logs_service),
):
    return await service.snapshot(body)


@router.get("/realtime/{server_id}/sequence", response_model=InternalAdminSequenceResponse)
async def current_admin_sequence(
    server_id: str,
    realtime: AdminRealtimePublisher = Depends(get_admin_realtime_publisher),
    settings: Settings = Depends(get_settings_dep),
):
    if server_id != settings.game_server_id:
        raise AppError(SERVER_NOT_AUTHORIZED, "Servidor não autorizado.", status_code=403)
    return InternalAdminSequenceResponse(
        serverId=server_id,
        sequence=await realtime.current_sequence(server_id),
    )


@router.post("/realtime/publish", response_model=AdminRealtimeEventOut)
async def publish_admin_realtime(
    body: InternalAdminRealtimePublishRequest,
    realtime: AdminRealtimePublisher = Depends(get_admin_realtime_publisher),
    settings: Settings = Depends(get_settings_dep),
):
    if body.serverId != settings.game_server_id:
        raise AppError(SERVER_NOT_AUTHORIZED, "Servidor não autorizado.", status_code=403)
    if body.version != 1:
        from app.core.errors import PROTOCOL_VERSION_UNSUPPORTED

        raise AppError(PROTOCOL_VERSION_UNSUPPORTED, "Versão administrativa incompatível.", status_code=409)
    if body.eventType not in GAME_SERVER_REALTIME_EVENTS:
        raise AppError("ADMIN_EVENT_TYPE_INVALID", "Evento administrativo inválido.", status_code=422)
    event = await realtime.publish(
        server_id=body.serverId,
        event_type=body.eventType,
        payload=body.payload,
    )
    return AdminRealtimeEventOut(**event.__dict__)


@router.get("/realtime/{server_id}/stream")
async def stream_admin_realtime(
    server_id: str,
    settings: Settings = Depends(get_settings_dep),
    redis=Depends(get_redis),
):
    if server_id != settings.game_server_id:
        raise AppError(SERVER_NOT_AUTHORIZED, "Servidor não autorizado.", status_code=403)

    async def events():
        subscriber = AdminRealtimeSubscriber(redis, server_id)
        async for event in subscriber.events():
            yield f"data:{json.dumps(asdict(event), separators=(',', ':'))}\n\n"

    return StreamingResponse(
        events(), media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
