from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ROLE_HIERARCHY_VIOLATION, TARGET_NOT_FOUND, AppError
from app.core.ids import new_uuid7
from app.core.security_utils import utcnow
from app.domain.permissions import PermissionCodes, RoleCodes
from app.models import Account, AccountRole, Role
from app.services.admin_audit import AdminAuditService
from app.services.authorization import AuthorizationService


class RoleService:
    def __init__(
        self,
        db: AsyncSession,
        authz: AuthorizationService,
        audit: AdminAuditService,
    ) -> None:
        self._db = db
        self._authz = authz
        self._audit = audit

    async def list_roles(self) -> list[Role]:
        return list((await self._db.scalars(select(Role).order_by(Role.priority))).all())

    async def list_account_roles(self, account_id: UUID) -> list[AccountRole]:
        return list(
            (
                await self._db.scalars(
                    select(AccountRole)
                    .where(AccountRole.account_id == account_id)
                    .order_by(AccountRole.created_at.desc())
                )
            ).all()
        )

    async def assign_role(
        self,
        *,
        actor_id: UUID,
        target_id: UUID,
        role_code: str,
        reason: str | None,
        correlation_id: str | None = None,
    ) -> AccountRole:
        if actor_id == target_id:
            raise AppError(ROLE_HIERARCHY_VIOLATION, "Não é permitido alterar a própria role.", status_code=403)

        target = await self._db.get(Account, target_id)
        if not target:
            raise AppError(TARGET_NOT_FOUND, "Conta não encontrada.", status_code=404)

        role = await self._db.scalar(select(Role).where(Role.code == role_code))
        if not role:
            raise AppError(TARGET_NOT_FOUND, "Role não encontrada.", status_code=404)

        await self._authz.require_permission(actor_id, PermissionCodes.ROLES_ASSIGN)
        actor_p = await self._authz.max_role_priority(actor_id)
        if role.priority >= actor_p and actor_p < 100:
            raise AppError(
                ROLE_HIERARCHY_VIOLATION,
                "Não é permitido atribuir role de nível igual ou superior.",
                status_code=403,
            )
        if role_code == RoleCodes.SUPERADMIN and actor_p < 100:
            raise AppError(
                ROLE_HIERARCHY_VIOLATION,
                "Somente SUPERADMIN pode atribuir SUPERADMIN.",
                status_code=403,
            )
        await self._authz.require_can_manage(actor_id, target_id)

        ar = AccountRole(
            id=new_uuid7(),
            account_id=target_id,
            role_id=role.id,
            assigned_by_account_id=actor_id,
            reason=reason,
            created_at=utcnow(),
        )
        self._db.add(ar)
        await self._db.flush()
        await self._authz.invalidate_cache(target_id)
        await self._audit.log(
            actor_account_id=actor_id,
            target_account_id=target_id,
            action_type="role.assign",
            required_permission=PermissionCodes.ROLES_ASSIGN,
            reason=reason,
            result="success",
            correlation_id=correlation_id,
            metadata={"role": role_code},
        )
        await self._db.commit()
        await self._db.refresh(ar)
        return ar

    async def revoke_role(
        self,
        *,
        actor_id: UUID,
        target_id: UUID,
        role_id: UUID,
        reason: str | None,
        correlation_id: str | None = None,
    ) -> AccountRole:
        if actor_id == target_id:
            raise AppError(ROLE_HIERARCHY_VIOLATION, "Não é permitido alterar a própria role.", status_code=403)

        ar = await self._db.scalar(
            select(AccountRole).where(
                AccountRole.id == role_id,
                AccountRole.account_id == target_id,
                AccountRole.revoked_at.is_(None),
            )
        )
        if not ar:
            raise AppError(TARGET_NOT_FOUND, "Atribuição de role não encontrada.", status_code=404)

        role = await self._db.get(Role, ar.role_id)
        if not role:
            raise AppError(TARGET_NOT_FOUND, "Role não encontrada.", status_code=404)

        await self._authz.require_permission(actor_id, PermissionCodes.ROLES_ASSIGN)
        await self._authz.require_can_manage(actor_id, target_id)
        await self._authz.protect_last_superadmin(target_id, role.code)

        ar.revoked_at = utcnow()
        ar.revoked_by_account_id = actor_id
        await self._db.flush()
        await self._authz.invalidate_cache(target_id)
        await self._audit.log(
            actor_account_id=actor_id,
            target_account_id=target_id,
            action_type="role.revoke",
            required_permission=PermissionCodes.ROLES_ASSIGN,
            reason=reason,
            result="success",
            correlation_id=correlation_id,
            metadata={"role": role.code},
        )
        await self._db.commit()
        await self._db.refresh(ar)
        return ar
