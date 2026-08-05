"""Alembic migration template."""

revision = $REVISION
down_revision = $DOWN_REVISION
branch_labels = $BRANCH_LABELS
depends_on = $DEPENDS_ON

from alembic import op
import sqlalchemy as sa
$IMPORTS


def upgrade() -> None:
    $UPGRADES


def downgrade() -> None:
    $DOWNGRADES
