"""CLI administrativa local: python -m app.cli <command>."""

from __future__ import annotations

import argparse
import asyncio
import sys
from uuid import UUID

from sqlalchemy import or_, select

from app.core.config import get_settings
from app.core.ids import new_uuid7
from app.core.security_utils import utcnow
from app.database.redis import get_redis
from app.database.session import SessionLocal
from app.db.seed_rbac import seed_rbac
from app.domain.permissions import RoleCodes
from app.models import Account, AccountRole, Role
from app.services.admin_audit import AdminAuditService
from app.services.authorization import AuthorizationService
from app.services.role_service import RoleService


async def cmd_seed_rbac(_args: argparse.Namespace) -> int:
    async with SessionLocal() as db:
        stats = await seed_rbac(db)
        print("seed-rbac ok:", stats)
    return 0


async def cmd_promote_superadmin(args: argparse.Namespace) -> int:
    async with SessionLocal() as db:
        await seed_rbac(db, assign_default_user=True)
        q = select(Account)
        if args.account_id:
            q = q.where(Account.id == UUID(args.account_id))
        elif args.username:
            q = q.where(Account.username == args.username.strip().lower())
        elif args.email:
            q = q.where(Account.email == args.email.strip().lower())
        else:
            print("Informe --account-id, --username ou --email", file=sys.stderr)
            return 2
        account = await db.scalar(q)
        if not account:
            print("Conta não encontrada.", file=sys.stderr)
            return 1
        role = await db.scalar(select(Role).where(Role.code == RoleCodes.SUPERADMIN))
        if not role:
            print("Role SUPERADMIN ausente — rode seed-rbac.", file=sys.stderr)
            return 1
        existing = await db.scalar(
            select(AccountRole).where(
                AccountRole.account_id == account.id,
                AccountRole.role_id == role.id,
                AccountRole.revoked_at.is_(None),
            )
        )
        if existing:
            print(f"Conta {account.username} já é SUPERADMIN.")
            return 0
        db.add(
            AccountRole(
                id=new_uuid7(),
                account_id=account.id,
                role_id=role.id,
                assigned_by_account_id=None,
                reason="cli promote-superadmin",
                created_at=utcnow(),
            )
        )
        audit = AdminAuditService(db)
        await audit.log(
            actor_account_id=account.id,
            target_account_id=account.id,
            action_type="cli.promote_superadmin",
            result="success",
            reason="cli promote-superadmin",
        )
        await db.commit()
        redis = await get_redis()
        authz = AuthorizationService(db, redis, get_settings())
        await authz.invalidate_cache(account.id)
        print(f"SUPERADMIN atribuído a {account.username} ({account.id})")
    return 0


async def cmd_list_account_roles(args: argparse.Namespace) -> int:
    async with SessionLocal() as db:
        account = await db.scalar(
            select(Account).where(
                or_(
                    Account.username == (args.username or "").lower(),
                    Account.email == (args.email or "").lower(),
                    Account.id == UUID(args.account_id) if args.account_id else False,
                )
            )
            if args.username or args.email or args.account_id
            else select(Account).limit(0)
        )
        if args.account_id and not account:
            account = await db.get(Account, UUID(args.account_id))
        if args.username and not account:
            account = await db.scalar(select(Account).where(Account.username == args.username.lower()))
        if not account:
            print("Conta não encontrada.", file=sys.stderr)
            return 1
        rows = (
            await db.scalars(select(AccountRole).where(AccountRole.account_id == account.id))
        ).all()
        print(f"account={account.username} id={account.id}")
        for ar in rows:
            role = await db.get(Role, ar.role_id)
            print(
                f"  assignment={ar.id} role={role.code if role else '?'} "
                f"revoked={ar.revoked_at} expires={ar.expires_at}"
            )
    return 0


async def cmd_assign_role(args: argparse.Namespace) -> int:
    async with SessionLocal() as db:
        redis = await get_redis()
        settings = get_settings()
        authz = AuthorizationService(db, redis, settings)
        audit = AdminAuditService(db)
        roles = RoleService(db, authz, audit)
        actor = await db.scalar(select(Account).where(Account.username == args.actor.lower()))
        target = await db.scalar(select(Account).where(Account.username == args.username.lower()))
        if not actor or not target:
            print("Actor ou target não encontrado.", file=sys.stderr)
            return 1
        await roles.assign_role(
            actor_id=actor.id,
            target_id=target.id,
            role_code=args.role,
            reason=args.reason or "cli assign-role",
        )
        print("ok")
    return 0


async def cmd_revoke_role(args: argparse.Namespace) -> int:
    async with SessionLocal() as db:
        redis = await get_redis()
        settings = get_settings()
        authz = AuthorizationService(db, redis, settings)
        audit = AdminAuditService(db)
        roles = RoleService(db, authz, audit)
        actor = await db.scalar(select(Account).where(Account.username == args.actor.lower()))
        if not actor:
            print("Actor não encontrado.", file=sys.stderr)
            return 1
        await roles.revoke_role(
            actor_id=actor.id,
            target_id=UUID(args.account_id),
            role_id=UUID(args.assignment_id),
            reason=args.reason,
        )
        print("ok")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="app.cli")
    sub = parser.add_subparsers(dest="command", required=True)

    p_seed = sub.add_parser("seed-rbac")
    p_seed.set_defaults(func=cmd_seed_rbac)

    p_promo = sub.add_parser("promote-superadmin")
    p_promo.add_argument("--account-id")
    p_promo.add_argument("--username")
    p_promo.add_argument("--email")
    p_promo.set_defaults(func=cmd_promote_superadmin)

    p_list = sub.add_parser("list-account-roles")
    p_list.add_argument("--account-id")
    p_list.add_argument("--username")
    p_list.add_argument("--email")
    p_list.set_defaults(func=cmd_list_account_roles)

    p_assign = sub.add_parser("assign-role")
    p_assign.add_argument("--actor", required=True, help="username do ator (deve poder assign)")
    p_assign.add_argument("--username", required=True, help="username alvo")
    p_assign.add_argument("--role", required=True)
    p_assign.add_argument("--reason")
    p_assign.set_defaults(func=cmd_assign_role)

    p_revoke = sub.add_parser("revoke-role")
    p_revoke.add_argument("--actor", required=True)
    p_revoke.add_argument("--account-id", required=True)
    p_revoke.add_argument("--assignment-id", required=True)
    p_revoke.add_argument("--reason")
    p_revoke.set_defaults(func=cmd_revoke_role)

    args = parser.parse_args(argv)
    return asyncio.run(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
