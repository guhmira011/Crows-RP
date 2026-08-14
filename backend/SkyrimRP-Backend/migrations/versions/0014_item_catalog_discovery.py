"""Add discovered/record_type/local_form_id/catalog_generation to item_catalog.

Revision ID: 0014_item_catalog_discovery
Revises: 0013_trade_system
Create Date: 2026-08-13
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0014_item_catalog_discovery"
down_revision = "0013_trade_system"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "item_catalog",
        sa.Column("discovered", sa.Boolean(), nullable=False, server_default=sa.text("true")),
    )
    op.add_column("item_catalog", sa.Column("record_type", sa.String(16), nullable=True))
    op.add_column("item_catalog", sa.Column("local_form_id", sa.BigInteger(), nullable=True))
    op.add_column("item_catalog", sa.Column("catalog_generation", sa.String(64), nullable=True))
    op.create_index("ix_item_catalog_record_type", "item_catalog", ["record_type"])
    op.create_index("ix_item_catalog_discovered", "item_catalog", ["discovered"])
    op.create_index("ix_item_catalog_enabled", "item_catalog", ["enabled"])


def downgrade() -> None:
    op.drop_index("ix_item_catalog_enabled", table_name="item_catalog")
    op.drop_index("ix_item_catalog_discovered", table_name="item_catalog")
    op.drop_index("ix_item_catalog_record_type", table_name="item_catalog")
    op.drop_column("item_catalog", "catalog_generation")
    op.drop_column("item_catalog", "local_form_id")
    op.drop_column("item_catalog", "record_type")
    op.drop_column("item_catalog", "discovered")
