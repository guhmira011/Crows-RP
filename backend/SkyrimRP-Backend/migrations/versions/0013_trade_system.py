"""player trade sessions, offers and active locks

Revision ID: 0013_trade_system
Revises: 0012_inventory_authoritative
Create Date: 2026-08-12
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0013_trade_system"
down_revision = "0012_inventory_authoritative"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "trade_sessions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("character_a_id", sa.Uuid(), sa.ForeignKey("characters.id", ondelete="CASCADE"), nullable=False),
        sa.Column("character_b_id", sa.Uuid(), sa.ForeignKey("characters.id", ondelete="CASCADE"), nullable=False),
        sa.Column("state", sa.String(32), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("settlement_id", sa.Uuid(), nullable=True),
        sa.Column(
            "inventory_transaction_id",
            sa.Uuid(),
            sa.ForeignKey("inventory_transactions.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("idempotency_key", sa.String(128), nullable=False),
        sa.Column("cancel_reason", sa.String(64), nullable=True),
        sa.Column("metadata_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("settling_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("settlement_id", name="uq_trade_sessions_settlement_id"),
        sa.UniqueConstraint("idempotency_key", name="uq_trade_sessions_idempotency_key"),
    )
    op.create_index("ix_trade_sessions_character_a_id", "trade_sessions", ["character_a_id"])
    op.create_index("ix_trade_sessions_character_b_id", "trade_sessions", ["character_b_id"])
    op.create_index("ix_trade_sessions_state", "trade_sessions", ["state"])
    op.create_index("ix_trade_sessions_expires_at", "trade_sessions", ["expires_at"])

    op.create_table(
        "trade_participants",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("session_id", sa.Uuid(), sa.ForeignKey("trade_sessions.id", ondelete="CASCADE"), nullable=False),
        sa.Column("character_id", sa.Uuid(), sa.ForeignKey("characters.id", ondelete="CASCADE"), nullable=False),
        sa.Column("role", sa.String(16), nullable=False),
        sa.Column("accepted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("confirmed_revision", sa.Integer(), nullable=True),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("session_id", "character_id", name="uq_trade_participant"),
    )
    op.create_index("ix_trade_participants_session_id", "trade_participants", ["session_id"])
    op.create_index("ix_trade_participants_character_id", "trade_participants", ["character_id"])

    op.create_table(
        "trade_offer_items",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("session_id", sa.Uuid(), sa.ForeignKey("trade_sessions.id", ondelete="CASCADE"), nullable=False),
        sa.Column(
            "owner_character_id",
            sa.Uuid(),
            sa.ForeignKey("characters.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("canonical_item_id", sa.String(160), nullable=False),
        sa.Column("base_id", sa.BigInteger(), nullable=False),
        sa.Column("plugin_name", sa.String(128), nullable=False, server_default="Skyrim.esm"),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.UniqueConstraint("session_id", "owner_character_id", "canonical_item_id", name="uq_trade_offer_item"),
    )
    op.create_index("ix_trade_offer_items_session_id", "trade_offer_items", ["session_id"])
    op.create_index("ix_trade_offer_items_owner_character_id", "trade_offer_items", ["owner_character_id"])

    op.create_table(
        "trade_active_locks",
        sa.Column("character_id", sa.Uuid(), sa.ForeignKey("characters.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("session_id", sa.Uuid(), sa.ForeignKey("trade_sessions.id", ondelete="CASCADE"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
    )
    op.create_index("ix_trade_active_locks_session_id", "trade_active_locks", ["session_id"])


def downgrade() -> None:
    op.drop_table("trade_active_locks")
    op.drop_table("trade_offer_items")
    op.drop_table("trade_participants")
    op.drop_table("trade_sessions")
