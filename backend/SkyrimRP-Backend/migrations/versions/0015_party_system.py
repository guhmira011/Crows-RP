"""party system — groups, members, invites

Revision ID: 0015_party_system
Revises: 0014_item_catalog_discovery
Create Date: 2026-08-13
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0015_party_system"
down_revision = "0014_item_catalog_discovery"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "parties",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("leader_character_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("characters.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("disbanded_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_parties_leader_character_id", "parties", ["leader_character_id"])
    op.create_index("ix_parties_status", "parties", ["status"])

    op.create_table(
        "party_members",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("party_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("parties.id", ondelete="CASCADE"), nullable=False),
        sa.Column("character_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("characters.id", ondelete="CASCADE"), nullable=False),
        sa.Column("role", sa.String(16), nullable=False),
        sa.Column("joined_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.UniqueConstraint("character_id", name="uq_party_member_character"),
    )
    op.create_index("ix_party_members_party_id", "party_members", ["party_id"])
    op.create_index("ix_party_members_character_id", "party_members", ["character_id"])

    op.create_table(
        "party_invites",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("party_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("parties.id", ondelete="CASCADE"), nullable=True),
        sa.Column("inviter_character_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("characters.id", ondelete="CASCADE"), nullable=False),
        sa.Column("invited_character_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("characters.id", ondelete="CASCADE"), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_party_invites_party_id", "party_invites", ["party_id"])
    op.create_index("ix_party_invites_inviter_character_id", "party_invites", ["inviter_character_id"])
    op.create_index("ix_party_invites_invited_character_id", "party_invites", ["invited_character_id"])
    op.create_index("ix_party_invites_status", "party_invites", ["status"])
    op.create_index("ix_party_invites_expires_at", "party_invites", ["expires_at"])
    op.create_index(
        "uq_party_invite_pending_target",
        "party_invites",
        ["invited_character_id"],
        unique=True,
        postgresql_where=sa.text("status = 'PENDING'"),
    )
    op.create_index(
        "uq_party_invite_pending_pair",
        "party_invites",
        ["inviter_character_id", "invited_character_id"],
        unique=True,
        postgresql_where=sa.text("status = 'PENDING'"),
    )


def downgrade() -> None:
    op.drop_index("uq_party_invite_pending_pair", table_name="party_invites")
    op.drop_index("uq_party_invite_pending_target", table_name="party_invites")
    op.drop_index("ix_party_invites_expires_at", table_name="party_invites")
    op.drop_index("ix_party_invites_status", table_name="party_invites")
    op.drop_index("ix_party_invites_invited_character_id", table_name="party_invites")
    op.drop_index("ix_party_invites_inviter_character_id", table_name="party_invites")
    op.drop_index("ix_party_invites_party_id", table_name="party_invites")
    op.drop_table("party_invites")
    op.drop_index("ix_party_members_character_id", table_name="party_members")
    op.drop_index("ix_party_members_party_id", table_name="party_members")
    op.drop_table("party_members")
    op.drop_index("ix_parties_status", table_name="parties")
    op.drop_index("ix_parties_leader_character_id", table_name="parties")
    op.drop_table("parties")
