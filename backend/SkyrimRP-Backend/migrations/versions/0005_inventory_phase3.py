"""inventory reconciliations phase 3

Revision ID: 0005_inventory_phase3
Revises: 0004_inventory_phase2
Create Date: 2026-08-06
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0005_inventory_phase3"
down_revision = "0004_inventory_phase2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "inventory_reconciliations",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("character_id", sa.Uuid(), sa.ForeignKey("characters.id", ondelete="CASCADE"), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("severity", sa.String(16), nullable=False, server_default="INFO"),
        sa.Column("live_revision", sa.Integer(), nullable=True),
        sa.Column("snapshot_revision", sa.Integer(), nullable=True),
        sa.Column("live_inventory_hash", sa.String(64), nullable=True),
        sa.Column("snapshot_inventory_hash", sa.String(64), nullable=True),
        sa.Column("triggered_by_type", sa.String(32), nullable=True),
        sa.Column("triggered_by_id", sa.String(64), nullable=True),
        sa.Column("correlation_id", sa.String(64), nullable=True),
        sa.Column("resolution", sa.String(64), nullable=True),
        sa.Column("resolution_reason", sa.Text(), nullable=True),
        sa.Column("resolved_by", sa.String(64), nullable=True),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("metadata_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
    )
    op.create_index("ix_inventory_reconciliations_character_id", "inventory_reconciliations", ["character_id"])
    op.create_index("ix_inventory_reconciliations_status", "inventory_reconciliations", ["status"])
    op.create_index("ix_inventory_reconciliations_correlation_id", "inventory_reconciliations", ["correlation_id"])

    op.create_table(
        "inventory_reconciliation_items",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "reconciliation_id",
            sa.Uuid(),
            sa.ForeignKey("inventory_reconciliations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("base_id", sa.BigInteger(), nullable=False),
        sa.Column("plugin_name", sa.String(128), nullable=True),
        sa.Column("editor_id", sa.String(128), nullable=True),
        sa.Column("divergence_type", sa.String(64), nullable=False),
        sa.Column("snapshot_quantity", sa.Integer(), nullable=True),
        sa.Column("live_quantity", sa.Integer(), nullable=True),
        sa.Column("expected_quantity", sa.Integer(), nullable=True),
        sa.Column("metadata_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )
    op.create_index(
        "ix_inventory_reconciliation_items_reconciliation_id",
        "inventory_reconciliation_items",
        ["reconciliation_id"],
    )


def downgrade() -> None:
    op.drop_table("inventory_reconciliation_items")
    op.drop_table("inventory_reconciliations")
