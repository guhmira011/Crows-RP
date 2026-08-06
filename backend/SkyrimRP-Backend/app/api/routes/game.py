from __future__ import annotations

from fastapi import APIRouter, Depends, Request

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
from app.services.game_administration import GameAdministrationService
from app.database.session import get_db
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.config import Settings
from app.core.errors import CHARACTER_NOT_FOUND, VALIDATION_ERROR, AppError
from app.core.security_utils import hash_ip
from app.database.redis import get_redis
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
