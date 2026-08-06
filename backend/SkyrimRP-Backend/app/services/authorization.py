from __future__ import annotations

import json
from uuid import UUID

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.errors import LAST_SUPERADMIN_PROTECTED, PERMISSION_DENIED, ROLE_HIERARCHY_VIOLATION, AppError
from app.core.security_utils import utcnow
from app.domain.permissions import RoleCodes
from app.models import AccountRole, Role, RolePermission, Permission


class AuthorizationService:
    def __init__(self, db: AsyncSession, redis, settings: Settings) -> None:
        self._db = db
        self._redis = redis
        self._settings = settings

    def _cache_key(self, account_id: UUID) -> str:
        return f"authz:account:{account_id}:permissions"

    async def invalidate_cache(self, account_id: UUID) -> None:
        await self._redis.delete(self._cache_key(account_id))

    async def get_active_roles(self, account_id: UUID) -> list[Role]:
        now = utcnow()
        stmt = (
            select(Role)
            .join(AccountRole, AccountRole.role_id == Role.id)
            .where(
                AccountRole.account_id == account_id,
                AccountRole.revoked_at.is_(None),
                or_(AccountRole.expires_at.is_(None), AccountRole.expires_at > now),
            )
        )
        return list((await self._db.scalars(stmt)).all())

    async def max_role_priority(self, account_id: UUID) -> int:
        roles = await self.get_active_roles(account_id)
        if not roles:
            return 0
        return max(r.priority for r in roles)

    async def get_effective_permissions(self, account_id: UUID) -> set[str]:
        key = self._cache_key(account_id)
        cached = await self._redis.get(key)
        if cached:
            try:
                return set(json.loads(cached))
            except json.JSONDecodeError:
                pass

        now = utcnow()
        stmt = (
            select(Permission.code)
            .join(RolePermission, RolePermission.permission_id == Permission.id)
            .join(Role, Role.id == RolePermission.role_id)
            .join(AccountRole, AccountRole.role_id == Role.id)
            .where(
                AccountRole.account_id == account_id,
                AccountRole.revoked_at.is_(None),
                or_(AccountRole.expires_at.is_(None), AccountRole.expires_at > now),
            )
            .distinct()
        )
        codes = set((await self._db.scalars(stmt)).all())
        await self._redis.setex(key, self._settings.authz_cache_ttl_seconds, json.dumps(sorted(codes)))
        return codes

    async def has_permission(self, account_id: UUID, permission_code: str) -> bool:
        perms = await self.get_effective_permissions(account_id)
        return permission_code in perms

    async def require_permission(self, account_id: UUID, permission_code: str) -> None:
        if not await self.has_permission(account_id, permission_code):
            raise AppError(PERMISSION_DENIED, "Permissão insuficiente.", status_code=403)

    async def can_manage_target(self, actor_id: UUID, target_id: UUID) -> bool:
        if actor_id == target_id:
            return False
        actor_p = await self.max_role_priority(actor_id)
        target_p = await self.max_role_priority(target_id)
        return actor_p > target_p

    async def require_can_manage(self, actor_id: UUID, target_id: UUID) -> None:
        if not await self.can_manage_target(actor_id, target_id):
            raise AppError(
                ROLE_HIERARCHY_VIOLATION,
                "Não é permitido administrar conta de nível igual ou superior.",
                status_code=403,
            )

    async def count_active_superadmins(self) -> int:
        now = utcnow()
        stmt = (
            select(func.count(func.distinct(AccountRole.account_id)))
            .join(Role, Role.id == AccountRole.role_id)
            .where(
                Role.code == RoleCodes.SUPERADMIN,
                AccountRole.revoked_at.is_(None),
                or_(AccountRole.expires_at.is_(None), AccountRole.expires_at > now),
            )
        )
        return int(await self._db.scalar(stmt) or 0)

    async def protect_last_superadmin(self, target_account_id: UUID, role_code: str) -> None:
        if role_code != RoleCodes.SUPERADMIN:
            return
        now = utcnow()
        has = await self._db.scalar(
            select(AccountRole.id)
            .join(Role, Role.id == AccountRole.role_id)
            .where(
                AccountRole.account_id == target_account_id,
                Role.code == RoleCodes.SUPERADMIN,
                AccountRole.revoked_at.is_(None),
                or_(AccountRole.expires_at.is_(None), AccountRole.expires_at > now),
            )
            .limit(1)
        )
        if not has:
            return
        if await self.count_active_superadmins() <= 1:
            raise AppError(
                LAST_SUPERADMIN_PROTECTED,
                "Não é permitido remover o último SUPERADMIN ativo.",
                status_code=403,
            )
