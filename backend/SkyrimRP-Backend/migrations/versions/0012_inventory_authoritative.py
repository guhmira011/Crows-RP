"""inventory authoritative state + catalog flags + dungeon container loot

Revision ID: 0012_inventory_authoritative
Revises: 0011_combat_xp_bandits_vampires
Create Date: 2026-08-12
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0012_inventory_authoritative"
down_revision = "0011_combat_xp_bandits_vampires"
branch_labels = None
depends_on = None

_NEW_TX_TYPES = (
    "TRADE",
    "PURCHASE",
    "SALE",
    "WORLD_PICKUP",
    "CONTAINER_TAKE",
    "DUNGEON_REWARD",
    "DROP",
    "DESTROY",
    "CRAFT",
    "CRAFT_CONSUME",
    "DEATH_DROP",
    "RECONCILIATION",
)


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        with op.get_context().autocommit_block():
            op.execute("ALTER TYPE inventory_snapshot_source ADD VALUE IF NOT EXISTS 'AUTHORITATIVE'")
            for value in _NEW_TX_TYPES:
                op.execute(f"ALTER TYPE inventory_transaction_type ADD VALUE IF NOT EXISTS '{value}'")

    op.add_column("item_catalog", sa.Column("max_stack", sa.Integer(), nullable=True))
    op.add_column(
        "item_catalog",
        sa.Column("buyable", sa.Boolean(), nullable=False, server_default=sa.text("true")),
    )
    op.add_column(
        "item_catalog",
        sa.Column("quest_item", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.add_column(
        "item_catalog",
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.add_column("item_catalog", sa.Column("canonical_id", sa.String(160), nullable=True))
    op.add_column("item_catalog", sa.Column("allowed_sources", postgresql.JSONB(astext_type=sa.Text()), nullable=True))
    op.create_index("ix_item_catalog_canonical_id", "item_catalog", ["canonical_id"], unique=True)

    op.add_column("inventory_transactions", sa.Column("source_type", sa.String(64), nullable=True))
    op.add_column("inventory_transactions", sa.Column("source_id", sa.String(128), nullable=True))
    op.add_column("inventory_transactions", sa.Column("destination_type", sa.String(64), nullable=True))
    op.add_column("inventory_transactions", sa.Column("destination_id", sa.String(128), nullable=True))
    op.add_column("inventory_transactions", sa.Column("committed_at", sa.DateTime(timezone=True), nullable=True))

    op.create_table(
        "character_inventory_entries",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("character_id", sa.Uuid(), sa.ForeignKey("characters.id", ondelete="CASCADE"), nullable=False),
        sa.Column("canonical_item_id", sa.String(160), nullable=False),
        sa.Column("base_id", sa.BigInteger(), nullable=False),
        sa.Column("plugin_name", sa.String(128), nullable=False, server_default="Skyrim.esm"),
        sa.Column("editor_id", sa.String(128), nullable=True),
        sa.Column("quantity", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("reserved_quantity", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("metadata_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.UniqueConstraint("character_id", "canonical_item_id", name="uq_character_inventory_item"),
    )
    op.create_index("ix_character_inventory_entries_character_id", "character_inventory_entries", ["character_id"])
    op.create_index("ix_character_inventory_entries_canonical_item_id", "character_inventory_entries", ["canonical_item_id"])

    op.create_table(
        "container_loot_generations",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("dungeon_id", sa.String(128), nullable=False),
        sa.Column("generation", sa.Integer(), nullable=False),
        sa.Column("loot_seed", sa.BigInteger(), nullable=True),
        sa.Column("status", sa.String(32), nullable=False, server_default="ACTIVE"),
        sa.Column("metadata_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("superseded_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("dungeon_id", "generation", name="uq_container_loot_generation"),
    )
    op.create_index("ix_container_loot_generations_dungeon_id", "container_loot_generations", ["dungeon_id"])
    op.create_index("ix_container_loot_generations_status", "container_loot_generations", ["status"])

    op.create_table(
        "container_loot_entries",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("dungeon_id", sa.String(128), nullable=False),
        sa.Column("generation", sa.Integer(), nullable=False),
        sa.Column("container_id", sa.String(64), nullable=False),
        sa.Column("loot_seed", sa.BigInteger(), nullable=True),
        sa.Column("canonical_item_id", sa.String(160), nullable=False),
        sa.Column("base_id", sa.BigInteger(), nullable=False),
        sa.Column("plugin_name", sa.String(128), nullable=False, server_default="Skyrim.esm"),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("remaining_quantity", sa.Integer(), nullable=False),
        sa.Column("metadata_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.UniqueConstraint(
            "dungeon_id",
            "generation",
            "container_id",
            "canonical_item_id",
            name="uq_container_loot_item",
        ),
    )
    op.create_index("ix_container_loot_entries_dungeon_id", "container_loot_entries", ["dungeon_id"])
    op.create_index("ix_container_loot_entries_generation", "container_loot_entries", ["generation"])
    op.create_index("ix_container_loot_entries_container_id", "container_loot_entries", ["container_id"])


def downgrade() -> None:
    op.drop_table("container_loot_entries")
    op.drop_table("container_loot_generations")
    op.drop_table("character_inventory_entries")
    op.drop_column("inventory_transactions", "committed_at")
    op.drop_column("inventory_transactions", "destination_id")
    op.drop_column("inventory_transactions", "destination_type")
    op.drop_column("inventory_transactions", "source_id")
    op.drop_column("inventory_transactions", "source_type")
    op.drop_index("ix_item_catalog_canonical_id", table_name="item_catalog")
    op.drop_column("item_catalog", "allowed_sources")
    op.drop_column("item_catalog", "canonical_id")
    op.drop_column("item_catalog", "enabled")
    op.drop_column("item_catalog", "quest_item")
    op.drop_column("item_catalog", "buyable")
    op.drop_column("item_catalog", "max_stack")
