from __future__ import annotations

from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.errors import (
    INVALID_PUNISHMENT_DURATION,
    PERMISSION_DENIED,
    PUNISHMENT_ALREADY_REVOKED,
    PUNISHMENT_NOT_FOUND,
    TARGET_NOT_FOUND,
    AppError,
)
from app.core.ids import new_uuid7
from app.core.security_utils import ensure_utc, utcnow
from app.domain.permissions import (
    GAME_BLOCKING_PUNISHMENT_TYPES,
    PUNISHMENT_PERMISSION_BY_TYPE,
    PermissionCodes,
    RoleCodes,
)
from app.models import Account, AccountStatus, Punishment, PunishmentStatus, PunishmentType
from app.services.admin_audit import AdminAuditService
from app.services.admin_elevation import AdminElevationService
from app.services.authorization import AuthorizationService
from app.services.game_administration import GameAdministrationService


class PunishmentService:
    def __init__(
        self,
        db: AsyncSession,
        settings: Settings,
        authz: AuthorizationService,
        audit: AdminAuditService,
        game_admin: GameAdministrationService,
        elevation: AdminElevationService,
    ) -> None:
        self._db = db
        self._settings = settings
        self._authz = authz
        self._audit = audit
        self._game_admin = game_admin
        self._elevation = elevation

    async def get_active_blocking(self, account_id: UUID) -> Punishment | None:
        now = utcnow()
        # Expire lazily
        actives = (
            await self._db.scalars(
                select(Punishment).where(
                    Punishment.account_id == account_id,
                    Punishment.status == PunishmentStatus.ACTIVE,
                    Punishment.type.in_([PunishmentType[t] for t in GAME_BLOCKING_PUNISHMENT_TYPES]),
                )
            )
        ).all()
        for p in actives:
            if p.expires_at and ensure_utc(p.expires_at) <= now:
                p.status = PunishmentStatus.EXPIRED
        await self._db.flush()
        for p in actives:
            if p.status == PunishmentStatus.ACTIVE and (
                p.expires_at is None or ensure_utc(p.expires_at) > now
            ):
                return p
        return None

    async def assert_can_play(self, account_id: UUID) -> None:
        blocking = await self.get_active_blocking(account_id)
        if blocking:
            raise AppError(
                "ACCOUNT_PUNISHED",
                "Conta com punição ativa que impede o jogo.",
                status_code=403,
                metadata={
                    "type": blocking.type.value,
                    "reason": blocking.reason,
                    "expiresAt": blocking.expires_at.isoformat() if blocking.expires_at else None,
                },
            )

    async def assert_can_login_launcher(self, account_id: UUID) -> None:
        blocking = await self.get_active_blocking(account_id)
        if not blocking:
            return
        if blocking.type == PunishmentType.PERMANENT_BAN and self._settings.permanent_ban_blocks_launcher:
            raise AppError(
                "ACCOUNT_BANNED",
                "Conta banida permanentemente.",
                status_code=403,
                metadata={"reason": blocking.reason},
            )
        if blocking.type == PunishmentType.SOFT_BAN and self._settings.soft_ban_blocks_launcher:
            raise AppError(
                "ACCOUNT_PUNISHED",
                "Conta com soft ban ativo.",
                status_code=403,
                metadata={"reason": blocking.reason},
            )

    def _max_duration(self, actor_priority: int) -> timedelta | None:
        if actor_priority >= 100:
            return None
        if actor_priority >= 30:
            return timedelta(days=self._settings.admin_max_punishment_days)
        if actor_priority >= 20:
            return timedelta(hours=self._settings.moderator_max_punishment_hours)
        return timedelta(0)

    async def create(
        self,
        *,
        actor_id: UUID,
        target_id: UUID,
        punishment_type: str,
        reason: str,
        internal_note: str | None,
        evidence_reference: str | None,
        expires_at: datetime | None,
        character_id: UUID | None,
        elevation_token: str | None,
        correlation_id: str | None = None,
    ) -> Punishment:
        target = await self._db.get(Account, target_id)
        if not target:
            raise AppError(TARGET_NOT_FOUND, "Conta não encontrada.", status_code=404)

        perm = PUNISHMENT_PERMISSION_BY_TYPE.get(punishment_type)
        if not perm:
            raise AppError("VALIDATION_ERROR", "Tipo de punição inválido.", status_code=422)

        await self._authz.require_permission(actor_id, perm)
        await self._authz.require_can_manage(actor_id, target_id)

        if punishment_type == "PERMANENT_BAN":
            await self._elevation.require(
                actor_id, elevation_token, scope="punishments.permanent_ban", consume=True
            )

        actor_p = await self._authz.max_role_priority(actor_id)
        max_dur = self._max_duration(actor_p)
        now = utcnow()
        if expires_at is not None:
            expires_at = ensure_utc(expires_at)
        if punishment_type in {"TEMP_SUSPENSION", "SOFT_BAN"}:
            if expires_at is None and punishment_type != "SOFT_BAN":
                raise AppError(INVALID_PUNISHMENT_DURATION, "expiresAt obrigatório.", status_code=422)
            if expires_at and expires_at <= now:
                raise AppError(INVALID_PUNISHMENT_DURATION, "expiresAt deve ser futuro.", status_code=422)
            if max_dur is not None and expires_at:
                if expires_at - now > max_dur + timedelta(seconds=5):
                    raise AppError(
                        INVALID_PUNISHMENT_DURATION,
                        "Duração acima do limite da sua role.",
                        status_code=422,
                    )
        if punishment_type == "PERMANENT_BAN":
            expires_at = None

        p = Punishment(
            id=new_uuid7(),
            account_id=target_id,
            character_id=character_id,
            type=PunishmentType[punishment_type],
            status=PunishmentStatus.ACTIVE,
            reason=reason,
            internal_note=internal_note,
            evidence_reference=evidence_reference,
            starts_at=now,
            expires_at=expires_at,
            created_by_account_id=actor_id,
            created_at=now,
        )
        self._db.add(p)
        await self._db.flush()

        if punishment_type in GAME_BLOCKING_PUNISHMENT_TYPES:
            await self._game_admin.disconnect_account(target_id)
            if punishment_type == "PERMANENT_BAN":
                target.status = AccountStatus.banned

        await self._audit.log(
            actor_account_id=actor_id,
            target_account_id=target_id,
            target_character_id=character_id,
            action_type=f"punishment.create.{punishment_type}",
            required_permission=perm,
            reason=reason,
            result="success",
            correlation_id=correlation_id,
            metadata={"punishmentId": str(p.id), "expiresAt": expires_at.isoformat() if expires_at else None},
        )
        await self._db.commit()
        await self._db.refresh(p)
        return p

    async def revoke(
        self,
        *,
        actor_id: UUID,
        punishment_id: UUID,
        reason: str | None,
        correlation_id: str | None = None,
    ) -> Punishment:
        await self._authz.require_permission(actor_id, PermissionCodes.PUNISHMENTS_REVOKE)
        p = await self._db.get(Punishment, punishment_id)
        if not p:
            raise AppError(PUNISHMENT_NOT_FOUND, "Punição não encontrada.", status_code=404)
        if p.status == PunishmentStatus.REVOKED:
            raise AppError(PUNISHMENT_ALREADY_REVOKED, "Punição já revogada.", status_code=409)
        await self._authz.require_can_manage(actor_id, p.account_id)

        p.status = PunishmentStatus.REVOKED
        p.revoked_at = utcnow()
        p.revoked_by_account_id = actor_id
        p.revoke_reason = reason
        if p.type == PunishmentType.PERMANENT_BAN:
            account = await self._db.get(Account, p.account_id)
            if account and account.status == AccountStatus.banned:
                account.status = AccountStatus.active

        await self._audit.log(
            actor_account_id=actor_id,
            target_account_id=p.account_id,
            action_type="punishment.revoke",
            required_permission=PermissionCodes.PUNISHMENTS_REVOKE,
            reason=reason,
            result="success",
            correlation_id=correlation_id,
            metadata={"punishmentId": str(p.id)},
        )
        await self._db.commit()
        await self._db.refresh(p)
        return p

    async def list_for_account(self, account_id: UUID) -> list[Punishment]:
        return list(
            (
                await self._db.scalars(
                    select(Punishment)
                    .where(Punishment.account_id == account_id)
                    .order_by(Punishment.created_at.desc())
                )
            ).all()
        )
