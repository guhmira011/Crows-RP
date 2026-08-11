"""bump spider combat xp to 500 for testing

Revision ID: 0008_spider_xp_500
Revises: 0007_combat_xp_rewards
Create Date: 2026-08-10
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0008_spider_xp_500"
down_revision = "0007_combat_xp_rewards"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        sa.text(
            """
            UPDATE combat_xp_rewards
            SET base_xp = 500, xp_per_level = 0, updated_at = now()
            WHERE template_id = 'spider'
            """
        )
    )


def downgrade() -> None:
    op.execute(
        sa.text(
            """
            UPDATE combat_xp_rewards
            SET base_xp = 55, xp_per_level = 10, updated_at = now()
            WHERE template_id = 'spider'
            """
        )
    )
