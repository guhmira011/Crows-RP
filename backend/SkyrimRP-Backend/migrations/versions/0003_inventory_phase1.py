"""inventory service phase 1

Revision ID: 0003_inventory_phase1
Revises: 0003_character_inventory
Create Date: 2026-08-06
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0003_inventory_phase1"
down_revision = "0003_character_inventory"
branch_labels = None
depends_on = None


def upgrade() -> None:
    snapshot_source = postgresql.ENUM(
        "SKYMP_LIVE",
        "CACHED_SNAPSHOT",
        "FAKE",
        "EMPTY",
        name="inventory_snapshot_source",
        create_type=False,
    )
    tx_type = postgresql.ENUM(
        "ADMIN_GRANT",
        "ADMIN_REMOVE",
        "ADMIN_EDIT",
        "PLAYER_TRADE",
        "SHOP_PURCHASE",
        "SHOP_SELL",
        "QUEST_REWARD",
        "ITEM_PICKED_UP",
        "ITEM_DROPPED",
        "ITEM_CONSUMED",
        "ROLLBACK",
        "SYNC_CORRECTION",
        name="inventory_transaction_type",
        create_type=False,
    )
    tx_status = postgresql.ENUM(
        "PENDING",
        "VALIDATING",
        "RESERVED",
        "APPLYING",
        "APPLIED",
        "FAILED",
        "ROLLED_BACK",
        "CANCELLED",
        name="inventory_transaction_status",
        create_type=False,
    )
    cmd_status = postgresql.ENUM(
        "PENDING",
        "APPLYING",
        "APPLIED",
        "FAILED",
        "DEAD_LETTER",
        "CANCELLED",
        name="inventory_command_status",
        create_type=False,
    )
    bind = op.get_bind()
    for enum_type in (snapshot_source, tx_type, tx_status, cmd_status):
        enum_type.create(bind, checkfirst=True)

    op.create_table(
        "item_catalog",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("base_id", sa.BigInteger(), nullable=False),
        sa.Column("plugin_name", sa.String(128), nullable=False, server_default="Skyrim.esm"),
        sa.Column("editor_id", sa.String(128), nullable=True),
        sa.Column("display_name", sa.String(256), nullable=False),
        sa.Column("item_type", sa.String(64), nullable=True),
        sa.Column("weight", sa.Float(), nullable=True),
        sa.Column("base_value", sa.Integer(), nullable=True),
        sa.Column("stackable", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("tradable", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("sellable", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("droppable", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("admin_only", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("metadata_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.UniqueConstraint("base_id", "plugin_name", name="uq_item_catalog_base_plugin"),
    )
    op.create_index("ix_item_catalog_base_id", "item_catalog", ["base_id"])
    op.create_index("ix_item_catalog_editor_id", "item_catalog", ["editor_id"])
    op.create_index("ix_item_catalog_item_type", "item_catalog", ["item_type"])

    op.create_table(
        "inventory_snapshots",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("character_id", sa.Uuid(), sa.ForeignKey("characters.id", ondelete="CASCADE"), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("source", snapshot_source, nullable=False),
        sa.Column("profile_id", sa.Integer(), nullable=True),
        sa.Column("actor_id", sa.BigInteger(), nullable=True),
        sa.Column("items_json", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("metadata_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("captured_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
    )
    op.create_index("ix_inventory_snapshots_character_id", "inventory_snapshots", ["character_id"])

    op.create_table(
        "inventory_transactions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("transaction_type", tx_type, nullable=False),
        sa.Column("status", tx_status, nullable=False),
        sa.Column(
            "source_character_id",
            sa.Uuid(),
            sa.ForeignKey("characters.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "target_character_id",
            sa.Uuid(),
            sa.ForeignKey("characters.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("created_by_type", sa.String(32), nullable=False),
        sa.Column("created_by_id", sa.String(64), nullable=True),
        sa.Column("idempotency_key", sa.String(128), nullable=False),
        sa.Column("correlation_id", sa.String(64), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("metadata_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("error_code", sa.String(64), nullable=True),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("applied_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("idempotency_key", name="uq_inventory_transactions_idempotency_key"),
    )
    op.create_index("ix_inventory_transactions_type", "inventory_transactions", ["transaction_type"])
    op.create_index("ix_inventory_transactions_status", "inventory_transactions", ["status"])
    op.create_index("ix_inventory_transactions_source_character_id", "inventory_transactions", ["source_character_id"])
    op.create_index("ix_inventory_transactions_target_character_id", "inventory_transactions", ["target_character_id"])
    op.create_index("ix_inventory_transactions_correlation_id", "inventory_transactions", ["correlation_id"])
    op.create_index("ix_inventory_transactions_idempotency_key", "inventory_transactions", ["idempotency_key"], unique=True)

    op.create_table(
        "inventory_transaction_items",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "transaction_id",
            sa.Uuid(),
            sa.ForeignKey("inventory_transactions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("base_id", sa.BigInteger(), nullable=False),
        sa.Column("plugin_name", sa.String(128), nullable=True),
        sa.Column("editor_id", sa.String(128), nullable=True),
        sa.Column("instance_id", sa.String(128), nullable=True),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("operation", sa.String(32), nullable=False),
        sa.Column("metadata_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )
    op.create_index("ix_inventory_transaction_items_transaction_id", "inventory_transaction_items", ["transaction_id"])

    op.create_table(
        "inventory_commands",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("character_id", sa.Uuid(), sa.ForeignKey("characters.id", ondelete="CASCADE"), nullable=False),
        sa.Column(
            "transaction_id",
            sa.Uuid(),
            sa.ForeignKey("inventory_transactions.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("status", cmd_status, nullable=False),
        sa.Column("payload_json", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("max_attempts", sa.Integer(), nullable=False, server_default="10"),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("applied_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_inventory_commands_character_id", "inventory_commands", ["character_id"])
    op.create_index("ix_inventory_commands_status", "inventory_commands", ["status"])
    op.create_index("ix_inventory_commands_transaction_id", "inventory_commands", ["transaction_id"])

    op.create_table(
        "inventory_reservations",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("character_id", sa.Uuid(), sa.ForeignKey("characters.id", ondelete="CASCADE"), nullable=False),
        sa.Column(
            "transaction_id",
            sa.Uuid(),
            sa.ForeignKey("inventory_transactions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("base_id", sa.BigInteger(), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("instance_id", sa.String(128), nullable=True),
        sa.Column("metadata_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
    )
    op.create_index("ix_inventory_reservations_character_id", "inventory_reservations", ["character_id"])
    op.create_index("ix_inventory_reservations_transaction_id", "inventory_reservations", ["transaction_id"])

    op.create_table(
        "inventory_audit_logs",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("character_id", sa.Uuid(), sa.ForeignKey("characters.id", ondelete="SET NULL"), nullable=True),
        sa.Column(
            "transaction_id",
            sa.Uuid(),
            sa.ForeignKey("inventory_transactions.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("correlation_id", sa.String(64), nullable=True),
        sa.Column("actor_account_id", sa.Uuid(), nullable=True),
        sa.Column("action", sa.String(64), nullable=False),
        sa.Column("ip_hash", sa.String(64), nullable=True),
        sa.Column("base_id", sa.BigInteger(), nullable=True),
        sa.Column("previous_quantity", sa.Integer(), nullable=True),
        sa.Column("current_quantity", sa.Integer(), nullable=True),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("metadata_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
    )
    op.create_index("ix_inventory_audit_logs_character_id", "inventory_audit_logs", ["character_id"])
    op.create_index("ix_inventory_audit_logs_transaction_id", "inventory_audit_logs", ["transaction_id"])
    op.create_index("ix_inventory_audit_logs_correlation_id", "inventory_audit_logs", ["correlation_id"])
    op.create_index("ix_inventory_audit_logs_actor_account_id", "inventory_audit_logs", ["actor_account_id"])
    op.create_index("ix_inventory_audit_logs_action", "inventory_audit_logs", ["action"])


def downgrade() -> None:
    op.drop_table("inventory_audit_logs")
    op.drop_table("inventory_reservations")
    op.drop_table("inventory_commands")
    op.drop_table("inventory_transaction_items")
    op.drop_table("inventory_transactions")
    op.drop_table("inventory_snapshots")
    op.drop_table("item_catalog")
    bind = op.get_bind()
    for name in (
        "inventory_command_status",
        "inventory_transaction_status",
        "inventory_transaction_type",
        "inventory_snapshot_source",
    ):
        postgresql.ENUM(name=name).drop(bind, checkfirst=True)
