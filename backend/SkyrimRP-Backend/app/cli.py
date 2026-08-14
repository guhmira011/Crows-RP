"""CLI administrativa local: python -m app.cli <command>."""

from __future__ import annotations

import argparse
import asyncio
import json
import subprocess
import sys
from pathlib import Path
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

REPO_ROOT = Path(__file__).resolve().parents[3]
APP_DIR = Path(__file__).resolve().parent
DATA_DIR = APP_DIR / "data"
DEFAULT_GENERATED = DATA_DIR / "generated" / "item_catalog.generated.json"
DOTNET_PROJECT = REPO_ROOT / "tools" / "dungeon-catalog" / "DungeonCatalog" / "DungeonCatalog.csproj"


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


def _load_plugins_file(path: Path | None) -> list[str]:
    from app.services.item_catalog_merge import load_plugins_allowlist

    return load_plugins_allowlist(path)


def cmd_generate_item_catalog(args: argparse.Namespace) -> int:
    data_dir = Path(args.data_dir)
    if not data_dir.is_dir():
        print(f"data-dir não encontrado: {data_dir}", file=sys.stderr)
        return 2

    plugins_file = Path(args.plugins_file) if args.plugins_file else DATA_DIR / "item_catalog.plugins.json"
    plugins = _load_plugins_file(plugins_file if plugins_file.exists() else None)
    missing = [p for p in plugins if not (data_dir / p).exists()]
    if missing:
        print("Plugins ausentes (não falhar silenciosamente):", file=sys.stderr)
        for p in missing:
            print(f"  - {p}", file=sys.stderr)
        return 1

    output = Path(args.output) if args.output else DEFAULT_GENERATED
    output.parent.mkdir(parents=True, exist_ok=True)

    if not DOTNET_PROJECT.exists():
        print(f"Projeto Mutagen não encontrado: {DOTNET_PROJECT}", file=sys.stderr)
        return 1

    cmd = [
        "dotnet",
        "run",
        "--project",
        str(DOTNET_PROJECT),
        "-c",
        "Release",
        "--",
        "--mode",
        "item",
        "--data-dir",
        str(data_dir),
        "--plugins",
        ",".join(plugins),
        "--output",
        str(output),
    ]
    print("Running:", " ".join(cmd))
    proc = subprocess.run(cmd, cwd=str(REPO_ROOT))
    if proc.returncode != 0:
        return proc.returncode

    from app.services.item_catalog_merge import merge_catalog, validate_catalog, write_effective_catalog
    from app.services.item_catalog import reload_item_catalog

    root = merge_catalog()
    write_effective_catalog(root)
    reload_item_catalog()
    print(f"Effective catalog items: {len(root.get('items') or [])}")
    print(f"Overrides applied: {(root.get('stats') or {}).get('overrides_applied')}")
    print(f"catalog_sha256: {root.get('catalog_sha256')}")

    if args.validate:
        errors = validate_catalog(root)
        if errors:
            print("Validation errors:", file=sys.stderr)
            for e in errors:
                print(f"  - {e}", file=sys.stderr)
            return 1
        print("Validation: ok")
    return 0


def cmd_validate_item_catalog(args: argparse.Namespace) -> int:
    from app.services.item_catalog_merge import (
        GENERATED_PATH,
        load_generated_catalog,
        load_overrides,
        merge_catalog,
        validate_catalog,
    )

    generated_path = Path(args.generated) if args.generated else GENERATED_PATH
    generated = load_generated_catalog(generated_path) if generated_path.exists() else None
    if generated is None and not generated_path.exists():
        print(f"generated catalog missing: {generated_path}", file=sys.stderr)
        # still allow legacy-only validation
    overrides = load_overrides(Path(args.overrides) if args.overrides else None)
    root = merge_catalog(generated=generated, overrides=overrides)
    errors = validate_catalog(root)
    stats = root.get("stats") or {}
    print(f"items={len(root.get('items') or [])} enabled={stats.get('enabled')} overrides={stats.get('overrides_applied')}")
    print(f"catalog_sha256={root.get('catalog_sha256')}")
    if errors:
        print("Validation FAILED:")
        for e in errors:
            print(f"  - {e}")
        return 1
    print("Validation: ok")
    return 0


async def cmd_seed_item_catalog(args: argparse.Namespace) -> int:
    from app.services.item_catalog_merge import merge_catalog, write_effective_catalog
    from app.services.inventory.catalog_seed import seed_item_catalog
    from app.services.item_catalog import reload_item_catalog

    root = merge_catalog()
    if args.write_effective:
        path = write_effective_catalog(root)
        print(f"wrote effective catalog: {path}")
    async with SessionLocal() as db:
        stats = await seed_item_catalog(db, effective=root, mark_missing_undiscovered=not args.keep_missing_enabled)
    reload_item_catalog()
    print("seed-item-catalog ok:", json.dumps(stats))
    return 0


async def cmd_reset_inventories(args: argparse.Namespace) -> int:
    """Wipe inventário de todos + starter aleatório (catálogo novo) para online."""
    from app.adapters.inventory.skymp import SkyMpInventoryAdapter
    from app.services.inventory.inventory_reset import reset_inventories_with_random_online
    from app.services.item_catalog import reload_item_catalog

    if not args.confirm:
        print("Recusar: passe --confirm para wipe global de inventários.", file=sys.stderr)
        return 2

    reload_item_catalog()
    redis = await get_redis()
    adapter = SkyMpInventoryAdapter(redis)
    async with SessionLocal() as db:
        result = await reset_inventories_with_random_online(
            db, redis, adapter, seed=args.seed
        )
    print(json.dumps(result, ensure_ascii=False, indent=2))
    wipe = result.get("wipe") or {}
    grants = result.get("grants") or {}
    print(
        f"wipe entries={wipe.get('entries_deleted')} "
        f"trades={wipe.get('trades_cancelled')} "
        f"online_kits={grants.get('online')}"
    )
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

    p_gen = sub.add_parser("generate-item-catalog", help="Scan plugins via Mutagen e gera catálogo")
    p_gen.add_argument("--data-dir", required=True, help="Pasta Data do Skyrim SE")
    p_gen.add_argument("--plugins-file", help="JSON allowlist de plugins")
    p_gen.add_argument("--output", help="Caminho do JSON gerado")
    p_gen.add_argument("--validate", action="store_true")
    p_gen.set_defaults(func=cmd_generate_item_catalog)

    p_val = sub.add_parser("validate-item-catalog", help="Valida generated + overrides")
    p_val.add_argument("--generated")
    p_val.add_argument("--overrides")
    p_val.set_defaults(func=cmd_validate_item_catalog)

    p_seed_cat = sub.add_parser("seed-item-catalog", help="Upsert catálogo efetivo no PostgreSQL")
    p_seed_cat.add_argument("--write-effective", action="store_true")
    p_seed_cat.add_argument(
        "--keep-missing-enabled",
        action="store_true",
        help="Não marca itens ausentes como discovered=false/enabled=false",
    )
    p_seed_cat.set_defaults(func=cmd_seed_item_catalog)

    p_reset = sub.add_parser(
        "reset-inventories",
        help="Wipe inventário de TODOS + kit aleatório do catálogo novo para online",
    )
    p_reset.add_argument("--confirm", action="store_true", help="Obrigatório para executar")
    p_reset.add_argument("--seed", type=int, default=None, help="Seed RNG opcional")
    p_reset.set_defaults(func=cmd_reset_inventories)

    args = parser.parse_args(argv)
    if asyncio.iscoroutinefunction(args.func):
        return asyncio.run(args.func(args))
    return int(args.func(args) or 0)


if __name__ == "__main__":
    raise SystemExit(main())
