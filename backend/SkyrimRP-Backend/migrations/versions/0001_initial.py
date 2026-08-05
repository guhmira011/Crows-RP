"""initial schema identity game tickets

Revision ID: 0001_initial
Revises:
Create Date: 2026-08-05
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0001_initial"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    account_status = postgresql.ENUM(
        "active", "disabled", "banned", "pending", name="account_status", create_type=False
    )
    refresh_status = postgresql.ENUM(
        "active", "revoked", "expired", name="refresh_session_status", create_type=False
    )
    character_status = postgresql.ENUM(
        "active", "dead", "archived", "banned", name="character_status", create_type=False
    )
    ticket_status = postgresql.ENUM(
        "pending", "consumed", "expired", "invalidated", name="game_ticket_status", create_type=False
    )

    bind = op.get_bind()
    for enum_type in (account_status, refresh_status, character_status, ticket_status):
        enum_type.create(bind, checkfirst=True)

    op.create_table(
        "accounts",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("username", sa.String(64), nullable=False),
        sa.Column("email", sa.String(255), nullable=False),
        sa.Column("password_hash", sa.Text(), nullable=False),
        sa.Column("status", account_status, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("last_login_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("failed_login_attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("locked_until", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_accounts_username", "accounts", ["username"], unique=True)
    op.create_index("ix_accounts_email", "accounts", ["email"], unique=True)

    op.create_table(
        "characters",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("account_id", sa.Uuid(), sa.ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False),
        sa.Column("slot_number", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(64), nullable=False, unique=True),
        sa.Column("status", character_status, nullable=False),
        sa.Column("race", sa.String(64), nullable=False, server_default="Nord"),
        sa.Column("sex", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("appearance_data", postgresql.JSONB(), nullable=True),
        sa.Column("last_world_or_cell", sa.BigInteger(), nullable=True),
        sa.Column("last_position_x", sa.Float(), nullable=True),
        sa.Column("last_position_y", sa.Float(), nullable=True),
        sa.Column("last_position_z", sa.Float(), nullable=True),
        sa.Column("last_angle_x", sa.Float(), nullable=True),
        sa.Column("last_angle_y", sa.Float(), nullable=True),
        sa.Column("last_angle_z", sa.Float(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("last_played_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("account_id", "slot_number", name="uq_character_account_slot"),
    )
    op.create_index("ix_characters_account_id", "characters", ["account_id"])

    op.create_table(
        "refresh_sessions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("account_id", sa.Uuid(), sa.ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False),
        sa.Column("token_hash", sa.Text(), nullable=True),
        sa.Column("refresh_token_hash", sa.Text(), nullable=False, unique=True),
        sa.Column("status", refresh_status, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("refresh_expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("ip_hash", sa.String(64), nullable=True),
        sa.Column("user_agent_hash", sa.String(64), nullable=True),
        sa.Column("selected_character_id", sa.Uuid(), sa.ForeignKey("characters.id", ondelete="SET NULL"), nullable=True),
    )
    op.create_index("ix_refresh_sessions_account_id", "refresh_sessions", ["account_id"])

    op.create_table(
        "engine_profiles",
        sa.Column("profile_id", sa.BigInteger(), sa.Identity(), primary_key=True),
        sa.Column("character_id", sa.Uuid(), sa.ForeignKey("characters.id", ondelete="CASCADE"), nullable=False, unique=True),
        sa.Column("server_id", sa.String(128), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
    )

    op.create_table(
        "game_tickets",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("account_id", sa.Uuid(), sa.ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False),
        sa.Column("character_id", sa.Uuid(), sa.ForeignKey("characters.id", ondelete="CASCADE"), nullable=False),
        sa.Column("ticket_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("status", ticket_status, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("server_id", sa.String(128), nullable=False),
    )
    op.create_index("ix_game_tickets_account_id", "game_tickets", ["account_id"])
    op.create_index("ix_game_tickets_character_id", "game_tickets", ["character_id"])

    op.create_table(
        "audit_logs",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("account_id", sa.Uuid(), nullable=True),
        sa.Column("character_id", sa.Uuid(), nullable=True),
        sa.Column("session_id", sa.Uuid(), nullable=True),
        sa.Column("event_type", sa.String(64), nullable=False),
        sa.Column("result", sa.String(32), nullable=False),
        sa.Column("ip_hash", sa.String(64), nullable=True),
        sa.Column("metadata_json", postgresql.JSONB(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
    )
    op.create_index("ix_audit_logs_account_id", "audit_logs", ["account_id"])
    op.create_index("ix_audit_logs_character_id", "audit_logs", ["character_id"])
    op.create_index("ix_audit_logs_event_type", "audit_logs", ["event_type"])


def downgrade() -> None:
    op.drop_table("audit_logs")
    op.drop_table("game_tickets")
    op.drop_table("engine_profiles")
    op.drop_table("refresh_sessions")
    op.drop_table("characters")
    op.drop_table("accounts")
    sa.Enum(name="game_ticket_status").drop(op.get_bind(), checkfirst=True)
    sa.Enum(name="character_status").drop(op.get_bind(), checkfirst=True)
    sa.Enum(name="refresh_session_status").drop(op.get_bind(), checkfirst=True)
    sa.Enum(name="account_status").drop(op.get_bind(), checkfirst=True)
