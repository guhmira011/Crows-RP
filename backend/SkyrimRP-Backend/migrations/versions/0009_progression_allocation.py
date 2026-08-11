"""progression allocation — skill/perk/vital points pós-level-up

Revision ID: 0009_progression_allocation
Revises: 0008_spider_xp_500
Create Date: 2026-08-10
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0009_progression_allocation"
down_revision = "0008_spider_xp_500"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "character_progression",
        sa.Column("unspent_skill_points", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "character_progression",
        sa.Column("unspent_perk_points", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "character_progression",
        sa.Column("unspent_vital_choices", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "character_progression",
        sa.Column("health_bonus", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "character_progression",
        sa.Column("magicka_bonus", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "character_progression",
        sa.Column("stamina_bonus", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "character_progression",
        sa.Column("perk_points_applied", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "character_progression",
        sa.Column(
            "skills",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )

    op.create_check_constraint(
        "ck_character_progression_skill_pts_nonneg",
        "character_progression",
        "unspent_skill_points >= 0",
    )
    op.create_check_constraint(
        "ck_character_progression_perk_pts_nonneg",
        "character_progression",
        "unspent_perk_points >= 0",
    )
    op.create_check_constraint(
        "ck_character_progression_vital_choices_nonneg",
        "character_progression",
        "unspent_vital_choices >= 0",
    )
    op.create_check_constraint(
        "ck_character_progression_health_bonus_nonneg",
        "character_progression",
        "health_bonus >= 0",
    )
    op.create_check_constraint(
        "ck_character_progression_magicka_bonus_nonneg",
        "character_progression",
        "magicka_bonus >= 0",
    )
    op.create_check_constraint(
        "ck_character_progression_stamina_bonus_nonneg",
        "character_progression",
        "stamina_bonus >= 0",
    )
    op.create_check_constraint(
        "ck_character_progression_perk_applied_nonneg",
        "character_progression",
        "perk_points_applied >= 0",
    )

    # Backfill: níveis já ganhos concedem pontos não gastos (ainda não alocados).
    op.execute(
        sa.text(
            """
            UPDATE character_progression
            SET
              unspent_skill_points = GREATEST(0, (level - 1) * 3),
              unspent_perk_points = GREATEST(0, (level - 1) * 1),
              unspent_vital_choices = GREATEST(0, (level - 1) * 1),
              updated_at = now()
            WHERE level > 1
            """
        )
    )


def downgrade() -> None:
    op.drop_constraint("ck_character_progression_perk_applied_nonneg", "character_progression", type_="check")
    op.drop_constraint("ck_character_progression_stamina_bonus_nonneg", "character_progression", type_="check")
    op.drop_constraint("ck_character_progression_magicka_bonus_nonneg", "character_progression", type_="check")
    op.drop_constraint("ck_character_progression_health_bonus_nonneg", "character_progression", type_="check")
    op.drop_constraint("ck_character_progression_vital_choices_nonneg", "character_progression", type_="check")
    op.drop_constraint("ck_character_progression_perk_pts_nonneg", "character_progression", type_="check")
    op.drop_constraint("ck_character_progression_skill_pts_nonneg", "character_progression", type_="check")
    op.drop_column("character_progression", "skills")
    op.drop_column("character_progression", "perk_points_applied")
    op.drop_column("character_progression", "stamina_bonus")
    op.drop_column("character_progression", "magicka_bonus")
    op.drop_column("character_progression", "health_bonus")
    op.drop_column("character_progression", "unspent_vital_choices")
    op.drop_column("character_progression", "unspent_perk_points")
    op.drop_column("character_progression", "unspent_skill_points")
