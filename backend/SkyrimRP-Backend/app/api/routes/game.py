from __future__ import annotations

import json
import time

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from app.api.dependencies import (
    AuthContext,
    client_ip,
    get_current_auth,
    get_game_administration_service,
    get_game_ticket_service,
    get_rate_limit,
    get_settings_dep,
    require_service_key,
)
from app.schemas.admin import DisconnectRequest
from app.schemas.inventory import (
    CharacterInventoryReadyRequest,
    InventoryMutateCommandOut,
    InventoryMutateResultBody,
    InventoryQueryRequestOut,
    InventoryQueryResultBody,
    PendingInventoryMutationsResponse,
    PendingInventoryQueriesResponse,
)
from app.services.game_administration import GameAdministrationService
from app.database.session import get_db
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.config import Settings
from app.core.errors import CHARACTER_NOT_FOUND, VALIDATION_ERROR, AppError
from app.core.security_utils import hash_ip
from app.database.redis import get_redis
from app.adapters.inventory.skymp import (
    INVENTORY_MUTATE_QUEUE_KEY,
    INVENTORY_MUTATE_RESULT_PREFIX,
    INVENTORY_QUERY_QUEUE_KEY,
    INVENTORY_QUERY_RESULT_PREFIX,
)
from app.api.dependencies import get_inventory_transaction_service
from app.services.inventory.transactions import InventoryTransactionService
from app.models import EngineProfile
from sqlalchemy import select
from app.schemas import (
    GameTicketResponse,
    ProfileAllocateRequest,
    ProfileAllocateResponse,
    ProfileLookupResponse,
    ServerStatusResponse,
    TicketConsumeRequest,
    TicketConsumeResponse,
)
from app.services.game_ticket import GameTicketService
from app.services.rate_limit import RateLimitService

router = APIRouter(tags=["game"])

GIVE_ITEM_QUEUE_KEY = "admin:give_item:queue"
GIVE_ITEM_MAX_ATTEMPTS = 120
INVENTORY_QUERY_RESULT_TTL_SECONDS = 30
INVENTORY_MUTATE_RESULT_TTL_SECONDS = 60


class GiveItemCommandOut(BaseModel):
    id: str
    characterId: str
    accountId: str | None = None
    profileId: int
    baseId: int
    count: int = Field(ge=1)


class PendingGiveItemsResponse(BaseModel):
    commands: list[GiveItemCommandOut]


class RequeueGiveItemRequest(BaseModel):
    commands: list[dict] = Field(default_factory=list)


@router.post("/api/v1/game/tickets", response_model=GameTicketResponse, status_code=201)
async def create_ticket(
    request: Request,
    auth: AuthContext = Depends(get_current_auth),
    service: GameTicketService = Depends(get_game_ticket_service),
    rate: RateLimitService = Depends(get_rate_limit),
    settings: Settings = Depends(get_settings_dep),
):
    await rate.check(
        f"ticket:acct:{auth.account_id}",
        settings.rate_limit_ticket_per_minute,
    )
    # Preferir selected_character_id da sessão (atualizado no select).
    character_id = auth.session.selected_character_id or auth.character_id
    if character_id is None:
        raise AppError(CHARACTER_NOT_FOUND, "Selecione um personagem antes de jogar.", status_code=400)

    ticket, record = await service.issue(
        account_id=auth.account_id,
        character_id=character_id,
        ip_hash=hash_ip(client_ip(request)),
    )
    return GameTicketResponse(
        ticket=ticket,
        expiresAt=record.expires_at,
        server={
            "address": settings.game_server_address,
            "port": settings.game_server_port,
        },
    )


@router.post(
    "/internal/v1/game/tickets/consume",
    response_model=TicketConsumeResponse,
    dependencies=[Depends(require_service_key)],
)
async def consume_ticket(
    body: TicketConsumeRequest,
    service: GameTicketService = Depends(get_game_ticket_service),
):
    account, character, _profile = await service.consume(body.ticket, body.serverId)
    return TicketConsumeResponse(
        valid=True,
        accountId=account.id,
        characterId=character.id,
        username=account.username,
    )


@router.post(
    "/internal/v1/profiles/allocate",
    response_model=ProfileAllocateResponse,
    dependencies=[Depends(require_service_key)],
)
async def allocate_profile(
    body: ProfileAllocateRequest,
    service: GameTicketService = Depends(get_game_ticket_service),
    settings: Settings = Depends(get_settings_dep),
):
    profile_id = await service.allocate_profile_committed(body.characterId, settings.game_server_id)
    return ProfileAllocateResponse(profileId=profile_id)


@router.get(
    "/internal/v1/profiles/{profile_id}",
    response_model=ProfileLookupResponse,
    dependencies=[Depends(require_service_key)],
)
async def lookup_profile(
    profile_id: int,
    service: GameTicketService = Depends(get_game_ticket_service),
):
    account, character = await service.lookup_profile(profile_id)
    return ProfileLookupResponse(
        accountId=account.id,
        characterId=character.id,
        characterName=character.name,
        status=character.status.value,
    )


@router.get(
    "/internal/v1/game/admin/pending-kicks",
    dependencies=[Depends(require_service_key)],
)
async def pending_kicks(redis=Depends(get_redis)):
    """Consome hints Redis kick_request:* para o adapter SkyMP."""
    character_ids: list[str] = []
    account_ids: list[str] = []
    keys = await redis.keys("kick_request:*")
    for key in keys:
        k = key.decode() if isinstance(key, bytes) else str(key)
        await redis.delete(k)
        suffix = k.split("kick_request:", 1)[-1]
        if suffix.startswith("account:"):
            account_ids.append(suffix.split("account:", 1)[-1])
        else:
            character_ids.append(suffix)
    return {"characterIds": character_ids, "accountIds": account_ids}


@router.get(
    "/internal/v1/game/admin/pending-give-items",
    response_model=PendingGiveItemsResponse,
    dependencies=[Depends(require_service_key)],
)
async def pending_give_items(redis=Depends(get_redis), limit: int = 40):
    """Consome comandos de give-item prontos para o gamemode aplicar."""
    now_ms = int(time.time() * 1000)
    ready: list[GiveItemCommandOut] = []
    deferred: list[str] = []
    for _ in range(max(1, min(limit, 100))):
        raw = await redis.lpop(GIVE_ITEM_QUEUE_KEY)
        if raw is None:
            break
        text = raw.decode() if isinstance(raw, bytes) else str(raw)
        try:
            data = json.loads(text)
        except json.JSONDecodeError:
            continue
        next_at = int(data.get("nextAt") or 0)
        if next_at > now_ms:
            deferred.append(text)
            continue
        try:
            ready.append(
                GiveItemCommandOut(
                    id=str(data["id"]),
                    characterId=str(data["characterId"]),
                    accountId=str(data["accountId"]) if data.get("accountId") else None,
                    profileId=int(data["profileId"]),
                    baseId=int(data["baseId"]),
                    count=int(data["count"]),
                )
            )
        except (KeyError, TypeError, ValueError):
            continue
    for item in deferred:
        await redis.rpush(GIVE_ITEM_QUEUE_KEY, item)
    return PendingGiveItemsResponse(commands=ready)


@router.post(
    "/internal/v1/game/admin/requeue-give-items",
    dependencies=[Depends(require_service_key)],
)
async def requeue_give_items(body: RequeueGiveItemRequest, redis=Depends(get_redis)):
    """Reenfileira entregas quando o personagem ainda não está online."""
    now_ms = int(time.time() * 1000)
    queued = 0
    dropped = 0
    for data in body.commands:
        if not isinstance(data, dict):
            continue
        attempts = int(data.get("attempts") or 0) + 1
        if attempts > GIVE_ITEM_MAX_ATTEMPTS:
            dropped += 1
            continue
        data["attempts"] = attempts
        data["nextAt"] = now_ms + 5000
        await redis.rpush(GIVE_ITEM_QUEUE_KEY, json.dumps(data))
        queued += 1
    return {"queued": queued, "dropped": dropped}


@router.get(
    "/internal/v1/game/admin/pending-inventory-queries",
    response_model=PendingInventoryQueriesResponse,
    dependencies=[Depends(require_service_key)],
)
async def pending_inventory_queries(redis=Depends(get_redis), limit: int = 40):
    """Consome pedidos de leitura de inventário para o gamemode (mp.get inventory)."""
    ready: list[InventoryQueryRequestOut] = []
    for _ in range(max(1, min(limit, 100))):
        raw = await redis.lpop(INVENTORY_QUERY_QUEUE_KEY)
        if raw is None:
            break
        text = raw.decode() if isinstance(raw, bytes) else str(raw)
        try:
            data = json.loads(text)
            ready.append(
                InventoryQueryRequestOut(
                    requestId=str(data["requestId"]),
                    profileId=int(data["profileId"]),
                    characterId=str(data["characterId"]) if data.get("characterId") else None,
                )
            )
        except (KeyError, TypeError, ValueError, json.JSONDecodeError):
            continue
    return PendingInventoryQueriesResponse(requests=ready)


@router.post(
    "/internal/v1/game/admin/inventory-query-result",
    dependencies=[Depends(require_service_key)],
)
async def inventory_query_result(body: InventoryQueryResultBody, redis=Depends(get_redis)):
    """Gamemode reporta o resultado de mp.get(actorId, 'inventory')."""
    key = f"{INVENTORY_QUERY_RESULT_PREFIX}{body.requestId}"
    payload = body.model_dump()
    await redis.setex(key, INVENTORY_QUERY_RESULT_TTL_SECONDS, json.dumps(payload))
    return {"ok": True, "requestId": body.requestId}


@router.get(
    "/internal/v1/game/admin/pending-inventory-mutations",
    response_model=PendingInventoryMutationsResponse,
    dependencies=[Depends(require_service_key)],
)
async def pending_inventory_mutations(redis=Depends(get_redis), limit: int = 40):
    """Consome comandos ADD_ITEM/REMOVE_ITEM para o gamemode aplicar via get/set."""
    ready: list[InventoryMutateCommandOut] = []
    for _ in range(max(1, min(limit, 100))):
        raw = await redis.lpop(INVENTORY_MUTATE_QUEUE_KEY)
        if raw is None:
            break
        text = raw.decode() if isinstance(raw, bytes) else str(raw)
        try:
            data = json.loads(text)
            ready.append(
                InventoryMutateCommandOut(
                    commandId=str(data["commandId"]),
                    transactionId=str(data["transactionId"]) if data.get("transactionId") else None,
                    characterId=str(data["characterId"]) if data.get("characterId") else None,
                    profileId=int(data["profileId"]),
                    operation=str(data["operation"]),
                    item=dict(data.get("item") or {}),
                    quantity=int(data["quantity"]),
                    allowRemoveEquipped=bool(data.get("allowRemoveEquipped")),
                    expected=dict(data.get("expected") or {}),
                    correlationId=str(data["correlationId"]) if data.get("correlationId") else None,
                )
            )
        except (KeyError, TypeError, ValueError, json.JSONDecodeError):
            continue
    return PendingInventoryMutationsResponse(commands=ready)


@router.post(
    "/internal/v1/game/admin/inventory-mutate-result",
    dependencies=[Depends(require_service_key)],
)
async def inventory_mutate_result(body: InventoryMutateResultBody, redis=Depends(get_redis)):
    key = f"{INVENTORY_MUTATE_RESULT_PREFIX}{body.commandId}"
    await redis.setex(key, INVENTORY_MUTATE_RESULT_TTL_SECONDS, json.dumps(body.model_dump()))
    return {"ok": True, "commandId": body.commandId}


@router.post(
    "/internal/v1/game/inventory/character-ready",
    dependencies=[Depends(require_service_key)],
)
async def inventory_character_ready(
    body: CharacterInventoryReadyRequest,
    service: InventoryTransactionService = Depends(get_inventory_transaction_service),
    tickets: GameTicketService = Depends(get_game_ticket_service),
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
):
    """Chamado pelo gamemode após spawn/actor pronto — processa comandos pendentes."""
    character_id = body.characterId
    if character_id is None:
        try:
            _account, character = await tickets.lookup_profile(int(body.profileId))
            character_id = character.id
        except AppError:
            profile = await db.scalar(
                select(EngineProfile).where(EngineProfile.profile_id == int(body.profileId))
            )
            if profile is None:
                raise AppError(CHARACTER_NOT_FOUND, "Perfil não encontrado.", status_code=404)
            character_id = profile.character_id

    await redis.set(
        f"presence:character:{character_id}",
        json.dumps({"profileId": body.profileId, "actorId": body.actorId}),
        ex=300,
    )
    result = await service.process_pending_commands(character_id)
    await db.commit()
    return {
        "characterId": str(character_id),
        "processed": result.processed,
        "applied": result.applied,
        "failed": result.failed,
        "remaining": result.remaining,
    }


@router.post(
    "/internal/v1/game/admin/disconnect",
    dependencies=[Depends(require_service_key)],
)
async def admin_disconnect(
    body: DisconnectRequest,
    game_admin: GameAdministrationService = Depends(get_game_administration_service),
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
):
    """Solicita kick/invalidação para o adapter SkyMP (service key)."""
    if body.accountId:
        result = await game_admin.disconnect_account(body.accountId)
        await db.commit()
        return {"ok": True, **result}
    if body.characterId:
        await redis.setex(f"kick_request:{body.characterId}", 60, "1")
        return {"ok": True, "characterId": str(body.characterId)}
    return {"ok": False, "error": "accountId or characterId required"}


@router.get("/api/v1/server/status", response_model=ServerStatusResponse)
async def public_server_status(
    settings: Settings = Depends(get_settings_dep),
    redis=Depends(get_redis),
):
    """Status público para o launcher (players via heartbeat do SkyMP)."""
    server_id = settings.game_server_id
    hb = await redis.get(f"heartbeat:server:{server_id}")
    online_raw = await redis.get(f"presence:server:{server_id}:online")
    max_raw = await redis.get(f"presence:server:{server_id}:maxPlayers")
    name = await redis.get(f"presence:server:{server_id}:name")

    def _as_int(value: object | None) -> int | None:
        if value is None:
            return None
        try:
            return int(value)
        except (TypeError, ValueError):
            return None

    if isinstance(name, bytes):
        name = name.decode("utf-8", errors="ignore")
    if isinstance(hb, bytes):
        hb = hb.decode("utf-8", errors="ignore")

    return ServerStatusResponse(
        serverId=server_id,
        online=bool(hb),
        players=_as_int(online_raw),
        maxPlayers=_as_int(max_raw),
        name=str(name) if name else None,
    )
