"""inventory service phase 2

Revision ID: 0004_inventory_phase2
Revises: 0003_inventory_phase1
Create Date: 2026-08-06
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0004_inventory_phase2"
down_revision = "0003_inventory_phase1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Enum values (PostgreSQL). Em SQLite/tests create_all usa o Enum Python atualizado.
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute("ALTER TYPE inventory_transaction_status ADD VALUE IF NOT EXISTS 'QUEUED'")
        op.execute(
            "ALTER TYPE inventory_transaction_status ADD VALUE IF NOT EXISTS 'REQUIRES_RECONCILIATION'"
        )
        op.execute("ALTER TYPE inventory_command_status ADD VALUE IF NOT EXISTS 'QUEUED'")
        op.execute(
            "ALTER TYPE inventory_command_status ADD VALUE IF NOT EXISTS 'REQUIRES_RECONCILIATION'"
        )

    op.add_column("inventory_transactions", sa.Column("payload_hash", sa.String(64), nullable=True))
    op.create_index("ix_inventory_transactions_payload_hash", "inventory_transactions", ["payload_hash"])

    op.add_column("inventory_commands", sa.Column("next_attempt_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("inventory_commands", sa.Column("last_error_code", sa.String(64), nullable=True))
    op.add_column("inventory_commands", sa.Column("last_error_message", sa.Text(), nullable=True))
    op.alter_column(
        "inventory_commands",
        "max_attempts",
        server_default="5",
        existing_type=sa.Integer(),
        existing_nullable=False,
    )

    op.add_column("inventory_audit_logs", sa.Column("command_id", sa.Uuid(), nullable=True))
    op.add_column("inventory_audit_logs", sa.Column("profile_id", sa.Integer(), nullable=True))
    op.add_column("inventory_audit_logs", sa.Column("actor_id", sa.BigInteger(), nullable=True))
    op.add_column("inventory_audit_logs", sa.Column("operation", sa.String(32), nullable=True))
    op.add_column("inventory_audit_logs", sa.Column("created_by_type", sa.String(32), nullable=True))
    op.add_column("inventory_audit_logs", sa.Column("created_by_id", sa.String(64), nullable=True))
    op.add_column("inventory_audit_logs", sa.Column("requested_quantity", sa.Integer(), nullable=True))
    op.add_column("inventory_audit_logs", sa.Column("status", sa.String(64), nullable=True))
    op.add_column("inventory_audit_logs", sa.Column("error_code", sa.String(64), nullable=True))
    op.add_column("inventory_audit_logs", sa.Column("error_message", sa.Text(), nullable=True))
    op.create_index("ix_inventory_audit_logs_command_id", "inventory_audit_logs", ["command_id"])


def downgrade() -> None:
    op.drop_index("ix_inventory_audit_logs_command_id", table_name="inventory_audit_logs")
    for col in (
        "error_message",
        "error_code",
        "status",
        "requested_quantity",
        "created_by_id",
        "created_by_type",
        "operation",
        "actor_id",
        "profile_id",
        "command_id",
    ):
        op.drop_column("inventory_audit_logs", col)

    op.drop_column("inventory_commands", "last_error_message")
    op.drop_column("inventory_commands", "last_error_code")
    op.drop_column("inventory_commands", "next_attempt_at")

    op.drop_index("ix_inventory_transactions_payload_hash", table_name="inventory_transactions")
    op.drop_column("inventory_transactions", "payload_hash")
