"""admin foundation protocol, permissions and audit fields

Revision ID: 0006_admin_foundation
Revises: 0005_inventory_phase3
Create Date: 2026-08-09
"""

from __future__ import annotations

from uuid import uuid4

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0017_admin_foundation"
down_revision = "0016_dungeon_combat_xp"
branch_labels = None
depends_on = None


PERMISSIONS = (
    ("game.players.read", "Listar jogadores online", "Consultar presença administrativa"),
    ("game.player.spectate", "Espectar jogador", "Iniciar e encerrar spectate administrativo"),
    ("game.player.noclip", "Noclip administrativo", "Ativar e desativar noclip autorizado"),
    ("game.player.teleport_to", "Ir até jogador", "Teleportar staff até um jogador"),
    ("game.player.bring", "Puxar jogador", "Teleportar jogador até a staff"),
    ("game.player.freeze", "Congelar jogador", "Freeze operacional de jogador"),
    ("game.player.heal", "Curar jogador", "Restaurar vida de jogador"),
    ("game.player.revive", "Reviver jogador", "Reviver jogador"),
    ("game.player.kill", "Matar jogador", "Aplicar morte administrativa"),
    ("economy.credit", "Creditar economia", "Criar crédito transacional"),
    ("economy.debit", "Debitar economia", "Criar débito transacional"),
)

MODERATOR_PERMISSIONS = {
    "game.players.read",
    "game.player.spectate",
    "game.player.teleport_to",
    "game.player.bring",
}


def upgrade() -> None:
    op.add_column("admin_actions", sa.Column("actor_character_id", sa.Uuid(), nullable=True))
    op.add_column("admin_actions", sa.Column("request_id", sa.String(128), nullable=True))
    op.add_column("admin_actions", sa.Column("idempotency_key", sa.String(128), nullable=True))
    op.add_column("admin_actions", sa.Column("actor_role_snapshot", postgresql.JSONB(), nullable=True))
    op.add_column("admin_actions", sa.Column("server_id", sa.String(128), nullable=True))
    op.add_column("admin_actions", sa.Column("game_session_id", sa.String(128), nullable=True))
    op.add_column(
        "admin_actions",
        sa.Column("success", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.add_column("admin_actions", sa.Column("error_code", sa.String(64), nullable=True))
    op.create_foreign_key(
        "fk_admin_actions_actor_character_id",
        "admin_actions",
        "characters",
        ["actor_character_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.execute(
        "UPDATE admin_actions SET success = true "
        "WHERE lower(result) IN ('success', 'allowed', 'ok')"
    )
    op.create_index("ix_admin_actions_request_id", "admin_actions", ["request_id"])
    op.create_index("ix_admin_actions_server_id", "admin_actions", ["server_id"])
    op.create_index(
        "ix_admin_actions_server_created_at", "admin_actions", ["server_id", "created_at"]
    )
    op.create_index(
        "ix_admin_actions_actor_created_at", "admin_actions", ["actor_account_id", "created_at"]
    )
    op.create_index(
        "ix_admin_actions_target_created_at", "admin_actions", ["target_account_id", "created_at"]
    )
    op.create_unique_constraint(
        "uq_admin_actions_actor_idempotency",
        "admin_actions",
        ["actor_account_id", "idempotency_key"],
    )

    bind = op.get_bind()
    metadata = sa.MetaData()
    permissions = sa.Table("permissions", metadata, autoload_with=bind)
    roles = sa.Table("roles", metadata, autoload_with=bind)
    role_permissions = sa.Table("role_permissions", metadata, autoload_with=bind)

    permission_ids: dict[str, object] = {}
    for code, name, description in PERMISSIONS:
        existing = bind.execute(sa.select(permissions.c.id).where(permissions.c.code == code)).scalar()
        permission_id = existing or uuid4()
        if existing is None:
            bind.execute(
                permissions.insert().values(
                    id=permission_id,
                    code=code,
                    name=name,
                    description=description,
                )
            )
        permission_ids[code] = permission_id

    for role_code in ("MODERATOR", "ADMIN", "SUPERADMIN"):
        role_id = bind.execute(sa.select(roles.c.id).where(roles.c.code == role_code)).scalar()
        if role_id is None:
            continue
        allowed = (
            MODERATOR_PERMISSIONS
            if role_code == "MODERATOR"
            else {code for code, _, _ in PERMISSIONS}
        )
        for code in allowed:
            permission_id = permission_ids[code]
            exists = bind.execute(
                sa.select(role_permissions.c.role_id).where(
                    role_permissions.c.role_id == role_id,
                    role_permissions.c.permission_id == permission_id,
                )
            ).scalar()
            if exists is None:
                bind.execute(
                    role_permissions.insert().values(
                        role_id=role_id,
                        permission_id=permission_id,
                    )
                )


def downgrade() -> None:
    bind = op.get_bind()
    metadata = sa.MetaData()
    permissions = sa.Table("permissions", metadata, autoload_with=bind)
    role_permissions = sa.Table("role_permissions", metadata, autoload_with=bind)
    codes = [code for code, _, _ in PERMISSIONS]
    ids = list(bind.execute(sa.select(permissions.c.id).where(permissions.c.code.in_(codes))).scalars())
    if ids:
        bind.execute(role_permissions.delete().where(role_permissions.c.permission_id.in_(ids)))
        bind.execute(permissions.delete().where(permissions.c.id.in_(ids)))

    op.drop_constraint("uq_admin_actions_actor_idempotency", "admin_actions", type_="unique")
    op.drop_index("ix_admin_actions_target_created_at", table_name="admin_actions")
    op.drop_index("ix_admin_actions_actor_created_at", table_name="admin_actions")
    op.drop_index("ix_admin_actions_server_created_at", table_name="admin_actions")
    op.drop_index("ix_admin_actions_server_id", table_name="admin_actions")
    op.drop_index("ix_admin_actions_request_id", table_name="admin_actions")
    op.drop_constraint("fk_admin_actions_actor_character_id", "admin_actions", type_="foreignkey")
    for column in (
        "error_code",
        "success",
        "game_session_id",
        "server_id",
        "actor_role_snapshot",
        "idempotency_key",
        "request_id",
        "actor_character_id",
    ):
        op.drop_column("admin_actions", column)
