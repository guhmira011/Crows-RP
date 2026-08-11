from __future__ import annotations

from fastapi import APIRouter, Depends, Response

from app.api.dependencies import get_game_ticket_service, get_settings_dep
from app.core.config import Settings
from app.core.errors import AppError
from app.schemas import MasterHeartbeatRequest, MasterSessionResponse
from app.services.game_ticket import GameTicketService
from app.database.redis import get_redis

router = APIRouter(tags=["skymp-adapter"])


@router.get("/api/servers/{server_id}/sessions/{session}", response_model=MasterSessionResponse)
async def master_get_session(
    server_id: str,
    session: str,
    settings: Settings = Depends(get_settings_dep),
    service: GameTicketService = Depends(get_game_ticket_service),
):
    """Contrato master-compatible do SkyMP Login (gameData.session = GameTicket)."""
    if server_id != settings.game_server_id:
        raise AppError("SERVER_NOT_AUTHORIZED", "Servidor não autorizado.", status_code=404)
    try:
        _account, _character, profile_id = await service.resolve_master_session(session, server_id)
    except AppError as exc:
        # SkyMP espera 404 para session not found / inválida
        raise AppError(exc.code, exc.message, status_code=404) from exc
    return MasterSessionResponse(user={"id": profile_id, "discordId": None})


@router.post("/api/servers/{server_id}")
async def master_heartbeat(
    server_id: str,
    body: MasterHeartbeatRequest,
    settings: Settings = Depends(get_settings_dep),
    redis=Depends(get_redis),
):
    if server_id != settings.game_server_id:
        return Response(status_code=404)
    await redis.set(f"heartbeat:server:{server_id}", "1", ex=30)
    if body.online is not None:
        await redis.set(f"presence:server:{server_id}:online", str(int(body.online)), ex=30)
    if body.maxPlayers is not None:
        await redis.set(f"presence:server:{server_id}:maxPlayers", str(int(body.maxPlayers)), ex=30)
    if body.name:
        await redis.set(f"presence:server:{server_id}:name", body.name[:120], ex=30)
    return Response(status_code=200)
