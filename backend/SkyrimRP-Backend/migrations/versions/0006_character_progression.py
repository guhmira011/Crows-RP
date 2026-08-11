"""character progression — XP / Crows Level autoritativo

Revision ID: 0006_character_progression
Revises: 0005_inventory_phase3
Create Date: 2026-08-10
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0006_character_progression"
down_revision = "0005_inventory_phase3"
branch_labels = None
depends_on = None


def _default_xp_required(level: int) -> int:
    if level <= 1:
        return 0
    return 250 * level * (level + 1) - 500


def upgrade() -> None:
    op.create_table(
        "level_progression",
        sa.Column("level", sa.Integer(), primary_key=True),
        sa.Column("xp_required", sa.BigInteger(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
    )

    op.create_table(
        "character_progression",
        sa.Column(
            "character_id",
            sa.Uuid(),
            sa.ForeignKey("characters.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("xp", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("level", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.CheckConstraint("xp >= 0", name="ck_character_progression_xp_nonneg"),
        sa.CheckConstraint("level >= 1", name="ck_character_progression_level_min"),
    )

    op.create_table(
        "xp_transactions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "character_id",
            sa.Uuid(),
            sa.ForeignKey("characters.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("amount", sa.BigInteger(), nullable=False),
        sa.Column("source", sa.String(32), nullable=False),
        sa.Column("source_id", sa.String(128), nullable=True),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("idempotency_key", sa.String(160), nullable=False),
        sa.Column("metadata_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("previous_xp", sa.BigInteger(), nullable=False),
        sa.Column("new_xp", sa.BigInteger(), nullable=False),
        sa.Column("previous_level", sa.Integer(), nullable=False),
        sa.Column("new_level", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.UniqueConstraint("idempotency_key", name="uq_xp_transactions_idempotency_key"),
        sa.CheckConstraint("amount != 0", name="ck_xp_transactions_amount_nonzero"),
    )
    op.create_index("ix_xp_transactions_character_id", "xp_transactions", ["character_id"])
    op.create_index("ix_xp_transactions_source", "xp_transactions", ["source"])
    op.create_index("ix_xp_transactions_source_id", "xp_transactions", ["source_id"])
    op.create_index("ix_xp_transactions_idempotency_key", "xp_transactions", ["idempotency_key"])
    op.create_index("ix_xp_transactions_created_at", "xp_transactions", ["created_at"])

    # Seed curva inicial níveis 1–100
    level_rows = [{"level": lvl, "xp_required": _default_xp_required(lvl)} for lvl in range(1, 101)]
    op.bulk_insert(
        sa.table(
            "level_progression",
            sa.column("level", sa.Integer),
            sa.column("xp_required", sa.BigInteger),
        ),
        level_rows,
    )

    # Backfill progressão para personagens existentes
    op.execute(
        sa.text(
            """
            INSERT INTO character_progression (character_id, xp, level)
            SELECT id, 0, 1 FROM characters
            ON CONFLICT (character_id) DO NOTHING
            """
        )
    )


def downgrade() -> None:
    op.drop_table("xp_transactions")
    op.drop_table("character_progression")
    op.drop_table("level_progression")
