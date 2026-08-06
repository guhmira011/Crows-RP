"""Seed idempotente de roles, permissions e account_roles USER."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ids import new_uuid7
from app.core.security_utils import utcnow
from app.domain.permissions import ALL_PERMISSIONS, ROLE_DEFINITIONS, ROLE_PERMISSION_MAP, RoleCodes
from app.models import Account, AccountRole, Permission, Role, RolePermission


async def seed_rbac(db: AsyncSession, *, assign_default_user: bool = True) -> dict[str, int]:
    roles_by_code: dict[str, Role] = {}
    created_roles = 0
    for code, name, description, priority in ROLE_DEFINITIONS:
        existing = await db.scalar(select(Role).where(Role.code == code))
        if existing:
            roles_by_code[code] = existing
            continue
        role = Role(
            id=new_uuid7(),
            code=code,
            name=name,
            description=description,
            is_system=True,
            priority=priority,
        )
        db.add(role)
        roles_by_code[code] = role
        created_roles += 1
    await db.flush()

    perms_by_code: dict[str, Permission] = {}
    created_perms = 0
    for code, name, description in ALL_PERMISSIONS:
        existing = await db.scalar(select(Permission).where(Permission.code == code))
        if existing:
            perms_by_code[code] = existing
            continue
        perm = Permission(id=new_uuid7(), code=code, name=name, description=description or None)
        db.add(perm)
        perms_by_code[code] = perm
        created_perms += 1
    await db.flush()

    linked = 0
    for role_code, perm_codes in ROLE_PERMISSION_MAP.items():
        role = roles_by_code[role_code]
        for pcode in perm_codes:
            perm = perms_by_code[pcode]
            exists = await db.scalar(
                select(RolePermission).where(
                    RolePermission.role_id == role.id,
                    RolePermission.permission_id == perm.id,
                )
            )
            if exists:
                continue
            db.add(RolePermission(role_id=role.id, permission_id=perm.id))
            linked += 1
    await db.flush()

    assigned_user = 0
    if assign_default_user:
        user_role = roles_by_code[RoleCodes.USER]
        accounts = (await db.scalars(select(Account))).all()
        now = utcnow()
        for account in accounts:
            active = await db.scalar(
                select(AccountRole).where(
                    AccountRole.account_id == account.id,
                    AccountRole.revoked_at.is_(None),
                )
            )
            if active:
                continue
            db.add(
                AccountRole(
                    id=new_uuid7(),
                    account_id=account.id,
                    role_id=user_role.id,
                    assigned_by_account_id=None,
                    reason="seed default USER",
                    created_at=now,
                )
            )
            assigned_user += 1
        await db.flush()

    await db.commit()
    return {
        "roles_created": created_roles,
        "permissions_created": created_perms,
        "role_permissions_linked": linked,
        "accounts_assigned_user": assigned_user,
    }
