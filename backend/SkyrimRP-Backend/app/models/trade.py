"""Models SQLAlchemy do Trade System."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import BigInteger, DateTime, ForeignKey, Integer, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import Uuid

from app.database.session import Base
from app.models.inventory import JsonDict


class TradeSessionRow(Base):
    __tablename__ = "trade_sessions"

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    character_a_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("characters.id", ondelete="CASCADE"), nullable=False, index=True
    )
    character_b_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("characters.id", ondelete="CASCADE"), nullable=False, index=True
    )
    state: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    settlement_id: Mapped[UUID | None] = mapped_column(Uuid(as_uuid=True), nullable=True, unique=True)
    inventory_transaction_id: Mapped[UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("inventory_transactions.id", ondelete="SET NULL"), nullable=True
    )
    idempotency_key: Mapped[str] = mapped_column(String(128), nullable=False, unique=True, index=True)
    cancel_reason: Mapped[str | None] = mapped_column(String(64), nullable=True)
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDict, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    settling_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    participants: Mapped[list["TradeParticipantRow"]] = relationship(
        "TradeParticipantRow",
        back_populates="session",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    offers: Mapped[list["TradeOfferItemRow"]] = relationship(
        "TradeOfferItemRow",
        back_populates="session",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class TradeParticipantRow(Base):
    __tablename__ = "trade_participants"
    __table_args__ = (UniqueConstraint("session_id", "character_id", name="uq_trade_participant"),)

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    session_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("trade_sessions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    character_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("characters.id", ondelete="CASCADE"), nullable=False, index=True
    )
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    confirmed_revision: Mapped[int | None] = mapped_column(Integer, nullable=True)
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    session: Mapped[TradeSessionRow] = relationship(back_populates="participants")


class TradeOfferItemRow(Base):
    """Oferta persistente — também é a fonte de ownership da reserva TRADE."""

    __tablename__ = "trade_offer_items"
    __table_args__ = (
        UniqueConstraint("session_id", "owner_character_id", "canonical_item_id", name="uq_trade_offer_item"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    session_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("trade_sessions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    owner_character_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("characters.id", ondelete="CASCADE"), nullable=False, index=True
    )
    canonical_item_id: Mapped[str] = mapped_column(String(160), nullable=False)
    base_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    plugin_name: Mapped[str] = mapped_column(String(128), nullable=False, default="Skyrim.esm")
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    session: Mapped[TradeSessionRow] = relationship(back_populates="offers")


class TradeActiveLockRow(Base):
    """Garante no máximo uma TradeSession ativa por personagem."""

    __tablename__ = "trade_active_locks"

    character_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("characters.id", ondelete="CASCADE"), primary_key=True
    )
    session_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("trade_sessions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
