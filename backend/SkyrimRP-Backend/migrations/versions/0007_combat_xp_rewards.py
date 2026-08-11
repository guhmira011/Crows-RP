"""combat xp rewards for monsters

Revision ID: 0007_combat_xp_rewards
Revises: 0006_character_progression
Create Date: 2026-08-10
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0007_combat_xp_rewards"
down_revision = "0006_character_progression"
branch_labels = None
depends_on = None

_SEED = (
    ("wolf", "Wolf", 40, 8),
    ("skeever", "Skeever", 25, 5),
    ("mudcrab", "Mudcrab", 20, 4),
    ("spider", "Frostbite Spider", 500, 0),  # testes: 500 XP fixo
)


def upgrade() -> None:
    op.create_table(
        "combat_xp_rewards",
        sa.Column("template_id", sa.String(64), primary_key=True),
        sa.Column("display_name", sa.String(128), nullable=True),
        sa.Column("base_xp", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("xp_per_level", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
    )
    op.bulk_insert(
        sa.table(
            "combat_xp_rewards",
            sa.column("template_id", sa.String),
            sa.column("display_name", sa.String),
            sa.column("base_xp", sa.Integer),
            sa.column("xp_per_level", sa.Integer),
        ),
        [
            {
                "template_id": t,
                "display_name": name,
                "base_xp": base,
                "xp_per_level": per,
            }
            for t, name, base, per in _SEED
        ],
    )


def downgrade() -> None:
    op.drop_table("combat_xp_rewards")
