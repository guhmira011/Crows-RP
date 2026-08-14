from __future__ import annotations

import json
import time
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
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
    ContainerTakeRequest,
    DungeonRewardRegisterRequest,
    EnsureInventoryProjectionRequest,
    InventoryMutateCommandOut,
    InventoryMutateResultBody,
    InventoryQueryRequestOut,
    InventoryQueryResultBody,
    PendingInventoryMutationsResponse,
    PendingInventoryQueriesResponse,
)
from app.schemas.trade import (
    GameTradeActionRequest,
    GameTradeConfirmRequest,
    GameTradeCreateRequest,
    GameTradeDisconnectRequest,
    GameTradeItemRemoveRequest,
    GameTradeItemRequest,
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
from app.api.dependencies import get_inventory_transaction_service, get_inventory_reconciliation_service, get_progression_service, get_combat_service, get_allocation_service, get_trade_service, get_party_service
from app.services.inventory.transactions import InventoryTransactionService
from app.services.progression.progression_service import ProgressionService
from app.services.progression.allocation_service import AllocationService
from app.services.combat.combat_service import CombatService
from app.services.party import merge_character_presence
from app.schemas.combat import CombatKillRequest, CombatKillResponse, CombatSpawnRegisterRequest
from app.schemas.party import (
    GamePartyActionRequest,
    GamePartyInviteRequest,
    GamePartyMemberActionRequest,
    GamePartyPresenceRequest,
    PartyAreMembersResponse,
)
from app.schemas.progression import (
    AcknowledgePerkPointsRequest,
    AllocateSkillsRequest,
    AllocateVitalRequest,
)
from app.api.routes.progression import allocation_to_response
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
async def inventory_query_result(body: InventoryQueryResultBody, redis=Depends(get_redis), db: AsyncSession = Depends(get_db)):
    """Gamemode reporta o resultado de mp.get(actorId, 'inventory')."""
    key = f"{INVENTORY_QUERY_RESULT_PREFIX}{body.requestId}"
    payload = body.model_dump()
    await redis.setex(key, INVENTORY_QUERY_RESULT_TTL_SECONDS, json.dumps(payload))
    # Heartbeat de presença: evita que trade pule sync por TTL expirado.
    if body.online and body.profileId is not None:
        profile = await db.scalar(select(EngineProfile).where(EngineProfile.profile_id == int(body.profileId)))
        if profile is not None:
            await merge_character_presence(
                redis,
                profile.character_id,
                {"profileId": int(body.profileId), "actorId": body.actorId},
            )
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
                    quantity=int(data.get("quantity") or 0),
                    allowRemoveEquipped=bool(data.get("allowRemoveEquipped")),
                    expected=dict(data.get("expected") or {}),
                    correlationId=str(data["correlationId"]) if data.get("correlationId") else None,
                    entries=list(data["entries"]) if isinstance(data.get("entries"), list) else None,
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
    recon_svc=Depends(get_inventory_reconciliation_service),
    progression: ProgressionService = Depends(get_progression_service),
    tickets: GameTicketService = Depends(get_game_ticket_service),
    trade_svc=Depends(get_trade_service),
    party_svc=Depends(get_party_service),
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
):
    """Chamado pelo gamemode após spawn/actor pronto — processa comandos pendentes + sync progressão."""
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

    await merge_character_presence(
        redis,
        character_id,
        {"profileId": body.profileId, "actorId": body.actorId},
    )
    await trade_svc.expire_stale()
    await trade_svc.recover_settling()
    await party_svc.expire_stale()
    # Login: se ainda houver PENDING com este personagem, o gamemode reenvia; locks órfãos já sanados em expire_stale.
    active_trade = await trade_svc.get_active(character_id)
    result = await service.process_pending_commands(character_id)
    from app.domain.inventory.enums import CreatedByType
    from app.services.inventory.transactions import InventoryOperationActor

    recon = await recon_svc.reconcile_inventory(
        character_id,
        actor=InventoryOperationActor(created_by_type=CreatedByType.SYSTEM, created_by_id="character-ready"),
    )
    progression_payload = await progression.on_character_ready(character_id)
    party_snap = await party_svc.snapshot(character_id)
    await db.commit()
    return {
        "characterId": str(character_id),
        "processed": result.processed,
        "applied": result.applied,
        "failed": result.failed,
        "remaining": result.remaining,
        "reconciliation": {"status": recon.status, "summary": recon.summary},
        "progression": progression_payload,
        "activeTradeSessionId": (active_trade or {}).get("sessionId"),
        "activeTradeState": (active_trade or {}).get("state"),
        "party": party_snap.model_dump(mode="json"),
    }


@router.post(
    "/internal/v1/game/inventory/ensure-projection",
    dependencies=[Depends(require_service_key)],
)
async def ensure_inventory_projection(
    body: EnsureInventoryProjectionRequest,
    tickets: GameTicketService = Depends(get_game_ticket_service),
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
):
    """Projeção leve: PostgreSQL autoritativo → SkyMP (REPLACE + nudge no gamemode).

    Usado no login (burst) e periodicamente para manter o cliente alinhado com o backend.
    """
    from app.adapters.inventory.skymp import SkyMpInventoryAdapter
    from app.services.inventory.sync import InventorySyncService

    character_id = body.characterId
    profile_id = body.profileId
    if character_id is None:
        if profile_id is None:
            raise AppError(VALIDATION_ERROR, "characterId ou profileId obrigatório", status_code=400)
        try:
            _account, character = await tickets.lookup_profile(int(profile_id))
            character_id = character.id
        except AppError:
            profile = await db.scalar(
                select(EngineProfile).where(EngineProfile.profile_id == int(profile_id))
            )
            if profile is None:
                raise AppError(CHARACTER_NOT_FOUND, "Perfil não encontrado.", status_code=404)
            character_id = profile.character_id
    if profile_id is None:
        profile = await db.scalar(select(EngineProfile).where(EngineProfile.character_id == character_id))
        if profile is not None:
            profile_id = int(profile.profile_id)

    if profile_id is not None and body.actorId is not None:
        await merge_character_presence(
            redis,
            character_id,
            {"profileId": int(profile_id), "actorId": int(body.actorId)},
        )

    sync = InventorySyncService(db, redis, SkyMpInventoryAdapter(redis))
    meta = {
        "characterId": str(character_id),
        "source": body.source or "ensure-projection",
        "profileId": profile_id,
        "actorId": body.actorId,
    }
    if body.forceDirty is not None:
        meta["forceDirty"] = bool(body.forceDirty)
    result = await sync.sync_character_inventory(
        character_id,
        metadata=meta,
        mark_reconciliation_on_failure=True,
    )
    await db.commit()
    return {
        "characterId": str(character_id),
        "profileId": profile_id,
        **result.as_dict(),
    }


@router.post(
    "/internal/v1/game/inventory/container-take",
    dependencies=[Depends(require_service_key)],
)
async def inventory_container_take(
    body: ContainerTakeRequest,
    service: InventoryTransactionService = Depends(get_inventory_transaction_service),
    tickets: GameTicketService = Depends(get_game_ticket_service),
    db: AsyncSession = Depends(get_db),
):
    from app.domain.inventory.enums import CreatedByType
    from app.domain.inventory.errors import InventoryError
    from app.services.inventory.transactions import InventoryOperationActor

    character_id = body.characterId
    if character_id is None:
        if body.profileId is None:
            raise AppError(VALIDATION_ERROR, "characterId ou profileId obrigatório", status_code=400)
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

    try:
        result = await service.take_from_container(
            character_id=character_id,
            item={"baseId": body.baseId, "pluginName": body.pluginName, "formDesc": body.formDesc},
            quantity=body.count,
            actor=InventoryOperationActor(
                created_by_type=CreatedByType.PLAYER,
                created_by_id=str(character_id),
            ),
            reason=f"CONTAINER_TAKE {body.dungeonId} gen {body.generation}",
            idempotency_key=body.idempotencyKey,
            dungeon_id=body.dungeonId,
            generation=body.generation,
            container_id=body.containerId,
            dungeon_state=body.dungeonState,
        )
    except (ValueError, InventoryError) as exc:
        code = getattr(exc, "code", str(exc))
        await db.commit()
        raise AppError(code, str(exc), status_code=400) from exc
    await db.commit()
    ok = result.status in {"APPLIED", "REQUIRES_RECONCILIATION"}
    return {
        "ok": ok,
        "status": result.status,
        "errorCode": result.error_code,
        "transactionId": str(result.transaction_id),
        "idempotentReplay": result.idempotent_replay,
        "playerInventory": result.player_entries or [],
        "containerInventory": result.container_entries or [],
        "currentQuantity": result.current_quantity,
    }


@router.post(
    "/internal/v1/game/inventory/dungeon-rewards",
    dependencies=[Depends(require_service_key)],
)
async def inventory_register_dungeon_rewards(
    body: DungeonRewardRegisterRequest,
    service: InventoryTransactionService = Depends(get_inventory_transaction_service),
    db: AsyncSession = Depends(get_db),
):
    from app.domain.inventory.enums import CreatedByType
    from app.services.inventory.transactions import InventoryOperationActor

    result = await service.register_dungeon_rewards(
        dungeon_id=body.dungeonId,
        generation=body.generation,
        loot_seed=body.lootSeed,
        containers=body.containers,
        actor=InventoryOperationActor(created_by_type=CreatedByType.SYSTEM, created_by_id="dungeon-rewards"),
        idempotency_key=body.idempotencyKey,
    )
    await db.commit()
    return result


@router.get(
    "/internal/v1/game/characters/{character_id}/progression",
    dependencies=[Depends(require_service_key)],
)
async def internal_get_progression(
    character_id: UUID,
    progression: ProgressionService = Depends(get_progression_service),
):
    """SkyMP/gamemode: estado autoritativo de XP/Level (Crows Level)."""
    return await progression.sync_payload(character_id)


@router.get(
    "/internal/v1/game/admin/pending-progression-syncs",
    dependencies=[Depends(require_service_key)],
)
async def pending_progression_syncs(
    progression: ProgressionService = Depends(get_progression_service),
    limit: int = 50,
):
    """Consome fila Redis progression:sync:queue para o gamemode aplicar no cliente."""
    items = await progression.drain_pending_syncs(limit=limit)
    return {"updates": items}


@router.post(
    "/internal/v1/game/characters/{character_id}/progression/perk-points/ack",
    dependencies=[Depends(require_service_key)],
)
async def ack_perk_points_applied(
    character_id: UUID,
    body: AcknowledgePerkPointsRequest,
    allocation: AllocationService = Depends(get_allocation_service),
    db: AsyncSession = Depends(get_db),
):
    """Gamemode confirma que addPerkPoints foi aplicado no ator do jogador."""
    result = await allocation.acknowledge_perk_points_applied(character_id, body.amount)
    await db.commit()
    return {
        "ok": True,
        "characterId": str(character_id),
        "spent": result.spent,
        "allocation": allocation_to_response(result.allocation).model_dump(),
    }


@router.post(
    "/internal/v1/game/characters/{character_id}/progression/allocate/skills",
    dependencies=[Depends(require_service_key)],
)
async def internal_allocate_skills(
    character_id: UUID,
    body: AllocateSkillsRequest,
    allocation: AllocationService = Depends(get_allocation_service),
    progression: ProgressionService = Depends(get_progression_service),
    db: AsyncSession = Depends(get_db),
):
    """Gamemode aloca skill points em nome do personagem (CEF sem JWT)."""
    result = await allocation.allocate_skills(character_id, body.allocations)
    snap = await progression.get_for_character(character_id, use_cache=False)
    await db.commit()
    return {
        "ok": True,
        "characterId": str(character_id),
        "spent": result.spent,
        "event": result.event,
        "allocation": allocation_to_response(result.allocation).model_dump(),
        "level": snap.level,
        "xp": snap.xp,
    }


@router.post(
    "/internal/v1/game/characters/{character_id}/progression/allocate/vital",
    dependencies=[Depends(require_service_key)],
)
async def internal_allocate_vital(
    character_id: UUID,
    body: AllocateVitalRequest,
    allocation: AllocationService = Depends(get_allocation_service),
    progression: ProgressionService = Depends(get_progression_service),
    db: AsyncSession = Depends(get_db),
):
    """Gamemode aloca escolha Health/Magicka/Stamina em nome do personagem."""
    result = await allocation.allocate_vital(character_id, body.vital)
    snap = await progression.get_for_character(character_id, use_cache=False)
    await db.commit()
    return {
        "ok": True,
        "characterId": str(character_id),
        "spent": result.spent,
        "vital": result.vital,
        "event": result.event,
        "allocation": allocation_to_response(result.allocation).model_dump(),
        "level": snap.level,
        "xp": snap.xp,
    }


@router.post(
    "/internal/v1/game/combat/spawn",
    dependencies=[Depends(require_service_key)],
)
async def combat_register_spawn(
    body: CombatSpawnRegisterRequest,
    combat: CombatService = Depends(get_combat_service),
    db: AsyncSession = Depends(get_db),
):
    """Gamemode registra spawn server-side (Crows place ou vanilla discovery)."""
    payload = await combat.register_spawn(
        spawn_id=body.spawnId,
        template_id=body.templateId,
        level=body.level,
        encounter_id=body.encounterId,
        zone_id=body.zoneId,
        base_form_desc=body.baseFormDesc,
        reference_form_desc=body.referenceFormDesc,
        cell_desc=body.cellDesc,
    )
    await db.commit()
    return {"ok": True, **payload}


@router.post(
    "/internal/v1/game/combat/kill",
    response_model=CombatKillResponse,
    dependencies=[Depends(require_service_key)],
)
async def combat_report_kill(
    body: CombatKillRequest,
    combat: CombatService = Depends(get_combat_service),
    db: AsyncSession = Depends(get_db),
):
    """
    Gamemode reporta morte de spawn. XP é calculado no servidor.
    Body NÃO deve conter amount — se enviado, é ignorado pelo schema.
    """
    result = await combat.report_kill(
        killer_character_id=body.killerCharacterId,
        spawn_id=body.spawnId,
        template_id=body.templateId,
        monster_level=body.monsterLevel,
        encounter_id=body.encounterId,
        base_form_desc=body.baseFormDesc,
        reference_form_desc=body.referenceFormDesc,
        cell_desc=body.cellDesc,
        killer_actor_form_id=body.killerActorFormId,
    )
    await db.commit()
    xp = result.xp_result
    return CombatKillResponse(
        awarded=result.awarded,
        idempotentReplay=result.idempotent_replay,
        spawnId=result.spawn_id,
        templateId=result.template_id,
        amount=result.amount,
        sourceRule=result.source_rule,
        previousXp=xp.previous_xp if xp else None,
        newXp=xp.new_xp if xp else None,
        previousLevel=xp.previous_level if xp else None,
        newLevel=xp.new_level if xp else None,
        levelUp=bool(xp.level_up) if xp else False,
        reason=result.reason,
    )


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


def _raise_trade(exc: Exception) -> None:
    from app.domain.inventory.errors import TRADE_NOT_FOUND, TRADE_NOT_PARTICIPANT, InventoryError

    if not isinstance(exc, InventoryError):
        raise exc
    status = 400
    if exc.code == TRADE_NOT_FOUND:
        status = 404
    elif exc.code == TRADE_NOT_PARTICIPANT:
        status = 403
    raise AppError(exc.code, str(exc), status_code=status) from exc


async def _resolve_game_character_id(
    *,
    character_id: UUID | None,
    profile_id: int | None,
    tickets: GameTicketService,
    db: AsyncSession,
) -> UUID:
    if character_id is not None:
        return character_id
    if profile_id is None:
        raise AppError(VALIDATION_ERROR, "characterId ou profileId obrigatório", status_code=400)
    try:
        _account, character = await tickets.lookup_profile(int(profile_id))
        return character.id
    except AppError:
        profile = await db.scalar(select(EngineProfile).where(EngineProfile.profile_id == int(profile_id)))
        if profile is None:
            raise AppError(CHARACTER_NOT_FOUND, "Perfil não encontrado.", status_code=404)
        return profile.character_id


@router.post("/internal/v1/game/trades", dependencies=[Depends(require_service_key)])
async def game_create_trade(
    body: GameTradeCreateRequest,
    service=Depends(get_trade_service),
    db: AsyncSession = Depends(get_db),
):
    from app.domain.inventory.enums import CreatedByType
    from app.domain.inventory.errors import InventoryError
    from app.services.inventory.transactions import InventoryOperationActor

    try:
        result = await service.request(
            character_a_id=body.characterId,
            character_b_id=body.targetCharacterId,
            actor=InventoryOperationActor(created_by_type=CreatedByType.PLAYER, created_by_id=str(body.characterId)),
            idempotency_key=body.idempotencyKey,
        )
    except InventoryError as exc:
        _raise_trade(exc)
    await db.commit()
    return result


@router.get("/internal/v1/game/trades/active", dependencies=[Depends(require_service_key)])
async def game_get_active_trade(
    character_id: UUID = Query(..., alias="characterId"),
    service=Depends(get_trade_service),
):
    snap = await service.get_active(character_id)
    if snap is None:
        return {"sessionId": None, "state": None}
    return snap


@router.get("/internal/v1/game/trades/{session_id}", dependencies=[Depends(require_service_key)])
async def game_get_trade(
    session_id: UUID,
    character_id: UUID = Query(..., alias="characterId"),
    service=Depends(get_trade_service),
):
    from app.domain.inventory.errors import InventoryError

    try:
        return await service.snapshot(session_id, character_id)
    except InventoryError as exc:
        _raise_trade(exc)


@router.post("/internal/v1/game/trades/{session_id}/accept", dependencies=[Depends(require_service_key)])
async def game_accept_trade(
    session_id: UUID,
    body: GameTradeActionRequest,
    service=Depends(get_trade_service),
    db: AsyncSession = Depends(get_db),
):
    from app.domain.inventory.errors import InventoryError

    try:
        result = await service.accept(session_id, body.characterId)
    except InventoryError as exc:
        _raise_trade(exc)
    await db.commit()
    return result


@router.post("/internal/v1/game/trades/{session_id}/decline", dependencies=[Depends(require_service_key)])
async def game_decline_trade(
    session_id: UUID,
    body: GameTradeActionRequest,
    service=Depends(get_trade_service),
    db: AsyncSession = Depends(get_db),
):
    from app.domain.inventory.errors import InventoryError

    try:
        result = await service.decline(session_id, body.characterId)
    except InventoryError as exc:
        _raise_trade(exc)
    await db.commit()
    return result


@router.post("/internal/v1/game/trades/{session_id}/items", dependencies=[Depends(require_service_key)])
async def game_add_trade_item(
    session_id: UUID,
    body: GameTradeItemRequest,
    service=Depends(get_trade_service),
    db: AsyncSession = Depends(get_db),
):
    from app.domain.inventory.enums import CreatedByType
    from app.domain.inventory.errors import InventoryError
    from app.services.inventory.transactions import InventoryOperationActor

    try:
        result = await service.add_item(
            session_id=session_id,
            character_id=body.characterId,
            item_id=body.itemId,
            quantity=body.quantity,
            expected_revision=body.revision,
            actor=InventoryOperationActor(created_by_type=CreatedByType.PLAYER, created_by_id=str(body.characterId)),
        )
    except InventoryError as exc:
        _raise_trade(exc)
    await db.commit()
    return result


@router.post("/internal/v1/game/trades/{session_id}/items/remove", dependencies=[Depends(require_service_key)])
async def game_remove_trade_item(
    session_id: UUID,
    body: GameTradeItemRemoveRequest,
    service=Depends(get_trade_service),
    db: AsyncSession = Depends(get_db),
):
    from app.domain.inventory.enums import CreatedByType
    from app.domain.inventory.errors import InventoryError
    from app.services.inventory.transactions import InventoryOperationActor

    try:
        result = await service.remove_item(
            session_id=session_id,
            character_id=body.characterId,
            item_id=body.itemId,
            quantity=body.quantity,
            expected_revision=body.revision,
            actor=InventoryOperationActor(created_by_type=CreatedByType.PLAYER, created_by_id=str(body.characterId)),
        )
    except InventoryError as exc:
        _raise_trade(exc)
    await db.commit()
    return result


@router.post("/internal/v1/game/trades/{session_id}/confirm", dependencies=[Depends(require_service_key)])
async def game_confirm_trade(
    session_id: UUID,
    body: GameTradeConfirmRequest,
    service=Depends(get_trade_service),
    db: AsyncSession = Depends(get_db),
):
    from app.domain.inventory.enums import CreatedByType
    from app.domain.inventory.errors import InventoryError
    from app.services.inventory.transactions import InventoryOperationActor
    from app.services.trade_projection import schedule_trade_settlement_sync

    try:
        result = await service.confirm(
            session_id=session_id,
            character_id=body.characterId,
            revision=body.revision,
            actor=InventoryOperationActor(created_by_type=CreatedByType.PLAYER, created_by_id=str(body.characterId)),
        )
    except InventoryError as exc:
        _raise_trade(exc)
    # COMMIT do settlement ANTES da projeção runtime.
    await db.commit()
    if result.get("pendingSyncCharacterIds"):
        # NÃO bloquear/cancelar o sync no HTTP (timeout antigo de 2.8s abandonava a projeção
        # e o client ficava com inventário stale até a próxima trade/login).
        schedule_trade_settlement_sync(result)
        result["projectionsAsync"] = True
        result.pop("pendingSyncCharacterIds", None)
    return result


@router.post("/internal/v1/game/trades/{session_id}/cancel", dependencies=[Depends(require_service_key)])
async def game_cancel_trade(
    session_id: UUID,
    body: GameTradeActionRequest,
    service=Depends(get_trade_service),
    db: AsyncSession = Depends(get_db),
):
    from app.domain.inventory.errors import InventoryError

    try:
        result = await service.cancel(session_id, body.characterId)
    except InventoryError as exc:
        _raise_trade(exc)
    await db.commit()
    return result


@router.post("/internal/v1/game/trades/{session_id}/abort-invite", dependencies=[Depends(require_service_key)])
async def game_abort_undelivered_invite(
    session_id: UUID,
    body: GameTradeActionRequest,
    service=Depends(get_trade_service),
    db: AsyncSession = Depends(get_db),
):
    """Gamemode: convite PENDING não entregue ao alvo — libera locks imediatamente."""
    from app.domain.inventory.errors import InventoryError

    try:
        result = await service.abort_undelivered_invite(session_id, body.characterId)
    except InventoryError as exc:
        _raise_trade(exc)
    await db.commit()
    return result


@router.post("/internal/v1/game/trades/character-disconnect", dependencies=[Depends(require_service_key)])
async def game_trade_disconnect(
    body: GameTradeDisconnectRequest,
    service=Depends(get_trade_service),
    tickets: GameTicketService = Depends(get_game_ticket_service),
    db: AsyncSession = Depends(get_db),
):
    from app.domain.inventory.errors import InventoryError

    character_id = await _resolve_game_character_id(
        character_id=body.characterId,
        profile_id=body.profileId,
        tickets=tickets,
        db=db,
    )
    try:
        result = await service.on_disconnect(character_id)
    except InventoryError as exc:
        _raise_trade(exc)
    await db.commit()
    return result or {"ok": True, "activeTrade": False}


def _raise_party(exc):
    from app.domain.party.errors import PARTY_INVITE_NOT_FOUND, PARTY_NOT_FOUND, PARTY_NOT_LEADER, PARTY_NOT_MEMBER, PartyError

    status = 400
    if exc.code in {PARTY_NOT_FOUND, PARTY_INVITE_NOT_FOUND}:
        status = 404
    elif exc.code in {PARTY_NOT_LEADER, PARTY_NOT_MEMBER}:
        status = 403
    raise AppError(exc.code, exc.message, status_code=status) from exc


@router.get("/internal/v1/game/party/active", dependencies=[Depends(require_service_key)])
async def game_party_active(
    characterId: UUID = Query(...),
    service=Depends(get_party_service),
):
    await service.expire_stale()
    return await service.snapshot(characterId)


@router.post("/internal/v1/game/party/invite", dependencies=[Depends(require_service_key)])
async def game_party_invite(
    body: GamePartyInviteRequest,
    service=Depends(get_party_service),
    db: AsyncSession = Depends(get_db),
):
    from app.domain.party.errors import PartyError

    try:
        result = await service.invite(body.characterId, body.targetCharacterId, require_online=True)
    except PartyError as exc:
        _raise_party(exc)
    await db.commit()
    return result


@router.post("/internal/v1/game/party/invites/{invite_id}/accept", dependencies=[Depends(require_service_key)])
async def game_party_accept(
    invite_id: UUID,
    body: GamePartyActionRequest,
    service=Depends(get_party_service),
    db: AsyncSession = Depends(get_db),
):
    from app.domain.party.errors import PartyError

    try:
        result = await service.accept(invite_id, body.characterId)
    except PartyError as exc:
        _raise_party(exc)
    await db.commit()
    return result


@router.post("/internal/v1/game/party/invites/{invite_id}/decline", dependencies=[Depends(require_service_key)])
async def game_party_decline(
    invite_id: UUID,
    body: GamePartyActionRequest,
    service=Depends(get_party_service),
    db: AsyncSession = Depends(get_db),
):
    from app.domain.party.errors import PartyError

    try:
        result = await service.decline(invite_id, body.characterId)
    except PartyError as exc:
        _raise_party(exc)
    await db.commit()
    return result


@router.post("/internal/v1/game/party/leave", dependencies=[Depends(require_service_key)])
async def game_party_leave(
    body: GamePartyActionRequest,
    service=Depends(get_party_service),
    db: AsyncSession = Depends(get_db),
):
    from app.domain.party.errors import PartyError

    try:
        result = await service.leave(body.characterId)
    except PartyError as exc:
        _raise_party(exc)
    await db.commit()
    return result


@router.post("/internal/v1/game/party/kick", dependencies=[Depends(require_service_key)])
async def game_party_kick(
    body: GamePartyMemberActionRequest,
    service=Depends(get_party_service),
    db: AsyncSession = Depends(get_db),
):
    from app.domain.party.errors import PartyError

    try:
        result = await service.kick(body.characterId, body.targetCharacterId)
    except PartyError as exc:
        _raise_party(exc)
    await db.commit()
    return result


@router.post("/internal/v1/game/party/promote", dependencies=[Depends(require_service_key)])
async def game_party_promote(
    body: GamePartyMemberActionRequest,
    service=Depends(get_party_service),
    db: AsyncSession = Depends(get_db),
):
    from app.domain.party.errors import PartyError

    try:
        result = await service.promote(body.characterId, body.targetCharacterId)
    except PartyError as exc:
        _raise_party(exc)
    await db.commit()
    return result


@router.post("/internal/v1/game/party/disband", dependencies=[Depends(require_service_key)])
async def game_party_disband(
    body: GamePartyActionRequest,
    service=Depends(get_party_service),
    db: AsyncSession = Depends(get_db),
):
    from app.domain.party.errors import PartyError

    try:
        result = await service.disband(body.characterId)
    except PartyError as exc:
        _raise_party(exc)
    await db.commit()
    return result


@router.post("/internal/v1/game/party/presence", dependencies=[Depends(require_service_key)])
async def game_party_presence(
    body: GamePartyPresenceRequest,
    service=Depends(get_party_service),
):
    await service.record_cell(body.characterId, body.cellDesc)
    return {"ok": True}


@router.get("/internal/v1/game/party/are-members", dependencies=[Depends(require_service_key)])
async def game_party_are_members(
    a: UUID = Query(...),
    b: UUID = Query(...),
    service=Depends(get_party_service),
):
    same = await service.are_party_members(a, b)
    party_id = await service.get_party_id(a) if same else None
    return PartyAreMembersResponse(sameParty=same, partyId=party_id)
