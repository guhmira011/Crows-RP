from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.errors import (
    ADMIN_PANEL_DISABLED,
    INVALID_ADMIN_SESSION,
    PROTOCOL_VERSION_UNSUPPORTED,
    SERVER_NOT_AUTHORIZED,
    TARGET_NOT_FOUND,
    AppError,
)
from app.domain.permissions import PermissionCodes
from app.models import Account, AdminAction, Character, EngineProfile
from app.schemas.admin_protocol import (
    ADMIN_PROTOCOL_VERSION,
    AdminActionCode,
    InternalAdminAuthorizeRequest,
    InternalAdminAuthorizeResponse,
    InternalAdminExecutionRequest,
    InternalAdminExecutionResponse,
)
from app.services.admin_audit import AdminAuditService
from app.services.admin_realtime import AdminRealtimePublisher
from app.services.authorization import AuthorizationService


ACTION_PERMISSION: dict[AdminActionCode, str] = {
    AdminActionCode.PLAYERS_READ: PermissionCodes.GAME_PLAYERS_READ,
    AdminActionCode.SPECTATE_START: PermissionCodes.GAME_PLAYER_SPECTATE,
    AdminActionCode.SPECTATE_STOP: PermissionCodes.GAME_PLAYER_SPECTATE,
    AdminActionCode.NOCLIP_ENABLE: PermissionCodes.GAME_PLAYER_NOCLIP,
    AdminActionCode.NOCLIP_DISABLE: PermissionCodes.GAME_PLAYER_NOCLIP,
    AdminActionCode.TELEPORT_TO: PermissionCodes.GAME_PLAYER_TELEPORT_TO,
    AdminActionCode.TELEPORT_COORDINATES: PermissionCodes.GAME_PLAYER_TELEPORT_TO,
    AdminActionCode.TELEPORT_BACK: PermissionCodes.GAME_PLAYER_TELEPORT_TO,
    AdminActionCode.BRING: PermissionCodes.GAME_PLAYER_BRING,
    AdminActionCode.FREEZE: PermissionCodes.GAME_PLAYER_FREEZE,
    AdminActionCode.UNFREEZE: PermissionCodes.GAME_PLAYER_FREEZE,
    AdminActionCode.HEAL: PermissionCodes.GAME_PLAYER_HEAL,
    AdminActionCode.REVIVE: PermissionCodes.GAME_PLAYER_REVIVE,
    AdminActionCode.KILL: PermissionCodes.GAME_PLAYER_KILL,
    AdminActionCode.PUNISHMENTS_READ: PermissionCodes.PUNISHMENTS_READ,
    AdminActionCode.WARN: PermissionCodes.PUNISHMENTS_WARN,
    AdminActionCode.KICK: PermissionCodes.PUNISHMENTS_KICK,
    AdminActionCode.TEMP_BAN: PermissionCodes.PUNISHMENTS_SUSPEND_SHORT,
    AdminActionCode.PERMANENT_BAN: PermissionCodes.PUNISHMENTS_PERMANENT_BAN,
    AdminActionCode.UNBAN: PermissionCodes.PUNISHMENTS_REVOKE,
    AdminActionCode.INVENTORY_VIEW: PermissionCodes.INVENTORY_VIEW,
    AdminActionCode.INVENTORY_TARGETS: PermissionCodes.INVENTORY_VIEW,
    AdminActionCode.INVENTORY_CATALOG: PermissionCodes.INVENTORY_VIEW,
    AdminActionCode.INVENTORY_GRANT: PermissionCodes.INVENTORY_GRANT,
    AdminActionCode.INVENTORY_REMOVE: PermissionCodes.INVENTORY_REMOVE,
    AdminActionCode.ECONOMY_READ: PermissionCodes.ECONOMY_READ,
    AdminActionCode.ECONOMY_TARGETS: PermissionCodes.ECONOMY_READ,
    AdminActionCode.ECONOMY_CREDIT: PermissionCodes.ECONOMY_CREDIT,
    AdminActionCode.ECONOMY_DEBIT: PermissionCodes.ECONOMY_DEBIT,
    AdminActionCode.LOGS_READ: PermissionCodes.AUDIT_READ,
}

TARGET_REQUIRED = frozenset(
    action for action in AdminActionCode
    if action not in {AdminActionCode.PLAYERS_READ, AdminActionCode.PUNISHMENTS_READ, AdminActionCode.INVENTORY_TARGETS, AdminActionCode.ECONOMY_READ, AdminActionCode.ECONOMY_TARGETS, AdminActionCode.LOGS_READ}
)


class AdminAuthorizationService:
    def __init__(
        self,
        db: AsyncSession,
        settings: Settings,
        authz: AuthorizationService,
        audit: AdminAuditService,
        realtime: AdminRealtimePublisher,
    ) -> None:
        self._db = db
        self._settings = settings
        self._authz = authz
        self._audit = audit
        self._realtime = realtime

    async def authorize(
        self, request: InternalAdminAuthorizeRequest
    ) -> InternalAdminAuthorizeResponse:
        actor_account: Account | None = None
        actor_character: Character | None = None
        roles: list[str] = []
        permission = ACTION_PERMISSION[request.action]
        try:
            if request.version != ADMIN_PROTOCOL_VERSION:
                raise AppError(
                    PROTOCOL_VERSION_UNSUPPORTED,
                    "Versão do protocolo administrativo não suportada.",
                    status_code=409,
                )
            if not self._settings.admin_panel_enabled:
                raise AppError(ADMIN_PANEL_DISABLED, "Painel administrativo desativado.", status_code=503)
            if request.serverId != self._settings.game_server_id:
                raise AppError(SERVER_NOT_AUTHORIZED, "Servidor não autorizado.", status_code=403)

            profile = await self._db.get(EngineProfile, request.actorProfileId)
            actor_character = await self._db.get(Character, request.actorCharacterId)
            if (
                profile is None
                or actor_character is None
                or profile.character_id != actor_character.id
                or profile.server_id != request.serverId
            ):
                raise AppError(INVALID_ADMIN_SESSION, "Sessão administrativa inválida.", status_code=401)
            actor_account = await self._db.get(Account, actor_character.account_id)
            if actor_account is None or actor_account.status.value != "active":
                raise AppError(INVALID_ADMIN_SESSION, "Sessão administrativa inválida.", status_code=401)

            role_rows = await self._authz.get_active_roles(actor_account.id)
            roles = sorted(role.code for role in role_rows)
            permissions = sorted(await self._authz.get_effective_permissions(actor_account.id))
            if permission not in permissions:
                await self._authz.require_permission(actor_account.id, permission)

            if request.action in TARGET_REQUIRED:
                if request.targetCharacterId is None:
                    raise AppError(TARGET_NOT_FOUND, "Personagem alvo não informado.", status_code=404)
                target = await self._db.get(Character, request.targetCharacterId)
                if target is None:
                    raise AppError(TARGET_NOT_FOUND, "Personagem alvo não encontrado.", status_code=404)
                # Autoalvo continua sujeito a permissão, elevação e auditoria,
                # mas não pode falhar na comparação de hierarquia consigo mesmo.
                if target.account_id != actor_account.id:
                    await self._authz.require_can_manage(actor_account.id, target.account_id)

            return InternalAdminAuthorizeResponse(
                requestId=request.requestId,
                authorized=True,
                actorAccountId=actor_account.id,
                actorCharacterId=actor_character.id,
                permission=permission,
                permissions=permissions,
                roles=roles,
                priority=max((role.priority for role in role_rows), default=0),
            )
        except AppError as exc:
            if actor_account is not None:
                existing = None
                if request.idempotencyKey:
                    existing = await self._db.scalar(
                        select(AdminAction).where(
                            AdminAction.actor_account_id == actor_account.id,
                            AdminAction.idempotency_key == request.idempotencyKey,
                        )
                    )
                if existing is None:
                    await self._audit.log(
                        actor_account_id=actor_account.id,
                        actor_character_id=actor_character.id if actor_character else None,
                        actor_role_snapshot={"roles": roles},
                        action_type="ADMIN_ACTION_DENIED",
                        required_permission=permission,
                        target_character_id=request.targetCharacterId,
                        result="denied",
                        request_id=request.requestId,
                        idempotency_key=request.idempotencyKey,
                        server_id=request.serverId,
                        game_session_id=request.gameSessionId,
                        success=False,
                        error_code=exc.code,
                        metadata={
                            "requestedAction": request.action.value,
                            "targetCharacterId": str(request.targetCharacterId) if request.targetCharacterId else None,
                            "errorCode": exc.code,
                        },
                    )
                await self._db.commit()
                if existing is None:
                    try:
                        await self._realtime.publish(
                            server_id=request.serverId,
                            event_type="ADMIN_ACTION_DENIED",
                            payload={
                                "requestId": request.requestId,
                                "requestedAction": request.action.value,
                                "errorCode": exc.code,
                            },
                        )
                    except Exception:
                        # Auditoria PostgreSQL já foi persistida. Realtime indisponível
                        # nunca transforma uma negativa em autorização.
                        pass
            raise

    async def record_execution(self, request: InternalAdminExecutionRequest) -> InternalAdminExecutionResponse:
        auth = await self.authorize(request)
        existing = None
        if request.idempotencyKey:
            existing = await self._db.scalar(select(AdminAction).where(
                AdminAction.actor_account_id == auth.actorAccountId,
                AdminAction.idempotency_key == request.idempotencyKey,
            ))
        if existing is not None:
            return InternalAdminExecutionResponse(
                requestId=request.requestId, success=existing.success, idempotentReplay=True,
            )
        target_account_id = None
        if request.targetCharacterId:
            target = await self._db.get(Character, request.targetCharacterId)
            target_account_id = target.account_id if target else None
        await self._audit.log(
            actor_account_id=auth.actorAccountId,
            actor_character_id=auth.actorCharacterId,
            actor_role_snapshot={"roles": auth.roles, "priority": auth.priority},
            action_type=request.action.value,
            target_account_id=target_account_id,
            target_character_id=request.targetCharacterId,
            required_permission=auth.permission,
            request_id=request.requestId,
            idempotency_key=request.idempotencyKey,
            server_id=request.serverId,
            game_session_id=request.gameSessionId,
            result="success" if request.success else "failed",
            success=request.success,
            error_code=request.errorCode,
            metadata={"executor": "SKYMP", **request.metadata},
        )
        await self._db.commit()
        try:
            await self._realtime.publish(
                server_id=request.serverId,
                event_type="admin:operation:completed",
                payload={"requestId": request.requestId, "action": request.action.value, "success": request.success},
            )
        except Exception:
            pass
        return InternalAdminExecutionResponse(requestId=request.requestId, success=request.success)
