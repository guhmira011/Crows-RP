"""Models SQLAlchemy do Party System."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from sqlalchemy import DateTime, ForeignKey, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import Uuid

from app.database.session import Base


class PartyRow(Base):
    __tablename__ = "parties"

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    leader_character_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("characters.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    status: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    disbanded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    members: Mapped[list["PartyMemberRow"]] = relationship(
        "PartyMemberRow",
        back_populates="party",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    invites: Mapped[list["PartyInviteRow"]] = relationship(
        "PartyInviteRow",
        back_populates="party",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class PartyMemberRow(Base):
    __tablename__ = "party_members"
    __table_args__ = (UniqueConstraint("character_id", name="uq_party_member_character"),)

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    party_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("parties.id", ondelete="CASCADE"), nullable=False, index=True
    )
    character_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("characters.id", ondelete="CASCADE"), nullable=False, index=True
    )
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    joined_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    party: Mapped[PartyRow] = relationship(back_populates="members")


class PartyInviteRow(Base):
    __tablename__ = "party_invites"

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    party_id: Mapped[UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("parties.id", ondelete="CASCADE"), nullable=True, index=True
    )
    inviter_character_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("characters.id", ondelete="CASCADE"), nullable=False, index=True
    )
    invited_character_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("characters.id", ondelete="CASCADE"), nullable=False, index=True
    )
    status: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    party: Mapped[PartyRow | None] = relationship(back_populates="invites")
