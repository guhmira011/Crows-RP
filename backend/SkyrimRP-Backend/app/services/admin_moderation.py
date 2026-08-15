from __future__ import annotations

from collections import Counter
from datetime import timedelta
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ADMIN_ELEVATION_REQUIRED, TARGET_NOT_FOUND, VALIDATION_ERROR, AppError
from app.core.security_utils import utcnow
from app.models import Account, AccountRole, AdminAction, Character, EngineProfile, Punishment, PunishmentStatus, Role
from app.schemas.admin_protocol import (
    AdminActionCode,
    AdminModerationTargetOut,
    InternalAdminAuthorizeRequest,
    InternalAdminModerationActionRequest,
    InternalAdminModerationActionResponse,
    InternalAdminModerationSnapshotResponse,
)
from app.services.admin_authorization import AdminAuthorizationService
from app.services.admin_elevation import AdminElevationService
from app.services.punishment import PunishmentService


class AdminModerationService:
    def __init__(
        self,
        db: AsyncSession,
        authorization: AdminAuthorizationService,
        punishments: PunishmentService,
        elevation: AdminElevationService,
    ) -> None:
        self._db = db
        self._authorization = authorization
        self._punishments = punishments
        self._elevation = elevation

    async def snapshot(
        self, request: InternalAdminAuthorizeRequest
    ) -> InternalAdminModerationSnapshotResponse:
        await self._authorization.authorize(request)
        characters = list((await self._db.scalars(select(Character).order_by(Character.name))).all())
        account_ids = {character.account_id for character in characters}
        role_rows = (
            await self._db.execute(
                select(AccountRole.account_id, Role.code)
                .join(Role, Role.id == AccountRole.role_id)
                .where(
                    AccountRole.account_id.in_(account_ids),
                    AccountRole.revoked_at.is_(None),
                )
            )
        ).all() if account_ids else []
        roles_by_account: dict[UUID, list[str]] = {}
        for account_id, role_code in role_rows:
            roles_by_account.setdefault(account_id, []).append(role_code)
        profiles = {
            profile.character_id: profile.profile_id
            for profile in (await self._db.scalars(select(EngineProfile))).all()
        }
        rows: list[AdminModerationTargetOut] = []
        for character in characters:
            history = list((await self._db.scalars(
                select(Punishment)
                .where(Punishment.account_id == character.account_id)
                .order_by(Punishment.created_at.desc())
            )).all())
            active = next((item for item in history if item.status == PunishmentStatus.ACTIVE), None)
            counts = Counter(item.type.value for item in history)
            roles = sorted(set(roles_by_account.get(character.account_id, [])))
            location = f"0x{character.last_world_or_cell:x}" if character.last_world_or_cell is not None else None
            public_id = str(profiles.get(character.id) or str(character.id)[:8])
            rows.append(AdminModerationTargetOut(
                characterId=character.id,
                displayName=character.name,
                publicId=public_id,
                isStaff=any(role != "USER" for role in roles),
                roles=roles,
                activePunishment={
                    "id": str(active.id),
                    "type": active.type.value,
                    "status": active.status.value,
                    "reason": active.reason,
                    "expiresAt": active.expires_at.isoformat() if active.expires_at else None,
                } if active else None,
                historyCounts=dict(counts),
                lastPunishmentAt=history[0].created_at.isoformat() if history else None,
                lastKnownLocation=location,
            ))
        return InternalAdminModerationSnapshotResponse(requestId=request.requestId, targets=rows)

    async def execute(
        self, request: InternalAdminModerationActionRequest
    ) -> InternalAdminModerationActionResponse:
        authorization = await self._authorization.authorize(request)
        if request.targetCharacterId is None:
            raise AppError(TARGET_NOT_FOUND, "Personagem alvo não informado.", status_code=404)
        target = await self._db.get(Character, request.targetCharacterId)
        if target is None:
            raise AppError(TARGET_NOT_FOUND, "Personagem alvo não encontrado.", status_code=404)

        # Dedup de idempotencia: o PunishmentService compartilhado nao rastreia
        # idempotency_key (feature que nao existia antes do painel de admin). Em
        # vez de alterar o servico compartilhado, checa o log de auditoria (que
        # ja tem idempotency_key desde a migration 0017) por uma execucao previa
        # bem-sucedida da MESMA acao antes de criar/revogar de novo.
        if request.idempotencyKey:
            prior = await self._db.scalar(
                select(AdminAction)
                .where(
                    AdminAction.actor_account_id == authorization.actorAccountId,
                    AdminAction.correlation_id == request.idempotencyKey,
                    AdminAction.result == "success",
                    AdminAction.action_type.like("punishment.%"),
                )
                .order_by(AdminAction.created_at.desc())
            )
            if prior is not None and prior.metadata_json and prior.metadata_json.get("punishmentId"):
                punishment = await self._db.get(Punishment, UUID(prior.metadata_json["punishmentId"]))
                if punishment is not None:
                    return InternalAdminModerationActionResponse(
                        requestId=request.requestId,
                        success=True,
                        idempotentReplay=True,
                        punishmentId=punishment.id,
                        punishmentType=punishment.type.value,
                        status=punishment.status.value,
                        targetCharacterId=target.id,
                        eventSequence=None,
                        requiresKickConfirmation=request.action == AdminActionCode.KICK,
                    )

        if request.action == AdminActionCode.UNBAN:
            if request.punishmentId is None:
                raise AppError(VALIDATION_ERROR, "Punição ativa não informada.", status_code=422)
            existing = await self._db.get(Punishment, request.punishmentId)
            if existing is None or existing.account_id != target.account_id:
                raise AppError(TARGET_NOT_FOUND, "Punição não pertence ao alvo.", status_code=404)
            punishment = await self._punishments.revoke(
                actor_id=authorization.actorAccountId,
                punishment_id=request.punishmentId,
                reason=request.reason,
                correlation_id=request.requestId,
            )
            # A PunishmentService atual nao rastreia idempotencia/sequencia de
            # eventos realtime (feature do painel original que nao existe aqui).
            replay, sequence = False, None
        else:
            type_by_action = {
                AdminActionCode.WARN: "WARNING",
                AdminActionCode.KICK: "KICK",
                AdminActionCode.TEMP_BAN: "TEMP_SUSPENSION",
                AdminActionCode.PERMANENT_BAN: "PERMANENT_BAN",
            }
            punishment_type = type_by_action.get(request.action)
            if punishment_type is None:
                raise AppError(VALIDATION_ERROR, "Ação de moderação inválida.", status_code=422)
            expires_at = None
            if request.action == AdminActionCode.TEMP_BAN:
                if request.durationMinutes is None:
                    raise AppError(VALIDATION_ERROR, "Duração obrigatória.", status_code=422)
                expires_at = utcnow() + timedelta(minutes=request.durationMinutes)
            elevation_token = None
            if request.action == AdminActionCode.PERMANENT_BAN:
                if request.confirmation != "BANIMENTO PERMANENTE":
                    raise AppError(VALIDATION_ERROR, "Confirmação explícita inválida.", status_code=422)
                if not request.elevationPassword:
                    raise AppError(ADMIN_ELEVATION_REQUIRED, "Reautenticação necessária.", status_code=403)
                actor = await self._db.get(Account, authorization.actorAccountId)
                if actor is None:
                    raise AppError(TARGET_NOT_FOUND, "Conta administrativa não encontrada.", status_code=404)
                elevated = await self._elevation.create(
                    actor, request.elevationPassword, scopes=["punishments.permanent_ban"]
                )
                elevation_token = elevated["elevationToken"]
            punishment = await self._punishments.create(
                actor_id=authorization.actorAccountId,
                target_id=target.account_id,
                punishment_type=punishment_type,
                reason=request.reason,
                internal_note=request.internalNote,
                evidence_reference=None,
                expires_at=expires_at,
                character_id=target.id,
                elevation_token=elevation_token,
                correlation_id=request.requestId,
            )
            replay, sequence = False, None
        return InternalAdminModerationActionResponse(
            requestId=request.requestId,
            success=True,
            idempotentReplay=replay,
            punishmentId=punishment.id,
            punishmentType=punishment.type.value,
            status=punishment.status.value,
            targetCharacterId=target.id,
            eventSequence=sequence,
            requiresKickConfirmation=request.action == AdminActionCode.KICK,
        )
