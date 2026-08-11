"""Models SQLAlchemy do Progression Service."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import JSON, BigInteger, CheckConstraint, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.types import Uuid

from app.database.session import Base

JsonDict = JSON().with_variant(JSONB(), "postgresql")


class CharacterProgressionRow(Base):
    __tablename__ = "character_progression"
    __table_args__ = (
        CheckConstraint("xp >= 0", name="ck_character_progression_xp_nonneg"),
        CheckConstraint("level >= 1", name="ck_character_progression_level_min"),
        CheckConstraint("unspent_skill_points >= 0", name="ck_character_progression_skill_pts_nonneg"),
        CheckConstraint("unspent_perk_points >= 0", name="ck_character_progression_perk_pts_nonneg"),
        CheckConstraint("unspent_vital_choices >= 0", name="ck_character_progression_vital_choices_nonneg"),
        CheckConstraint("health_bonus >= 0", name="ck_character_progression_health_bonus_nonneg"),
        CheckConstraint("magicka_bonus >= 0", name="ck_character_progression_magicka_bonus_nonneg"),
        CheckConstraint("stamina_bonus >= 0", name="ck_character_progression_stamina_bonus_nonneg"),
        CheckConstraint("perk_points_applied >= 0", name="ck_character_progression_perk_applied_nonneg"),
    )

    character_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("characters.id", ondelete="CASCADE"),
        primary_key=True,
    )
    xp: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    level: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    unspent_skill_points: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    unspent_perk_points: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    unspent_vital_choices: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    health_bonus: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    magicka_bonus: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    stamina_bonus: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    perk_points_applied: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    skills: Mapped[dict[str, Any]] = mapped_column(JsonDict, nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class LevelProgressionRow(Base):
    """Tabela configurável: xp_required = XP total acumulado para atingir o nível."""

    __tablename__ = "level_progression"

    level: Mapped[int] = mapped_column(Integer, primary_key=True)
    xp_required: Mapped[int] = mapped_column(BigInteger, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class XpTransactionRow(Base):
    __tablename__ = "xp_transactions"
    __table_args__ = (
        UniqueConstraint("idempotency_key", name="uq_xp_transactions_idempotency_key"),
        CheckConstraint("amount != 0", name="ck_xp_transactions_amount_nonzero"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    character_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("characters.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    amount: Mapped[int] = mapped_column(BigInteger, nullable=False)
    source: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    source_id: Mapped[str | None] = mapped_column(String(128), nullable=True, index=True)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    idempotency_key: Mapped[str] = mapped_column(String(160), nullable=False, index=True)
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDict, nullable=True)
    previous_xp: Mapped[int] = mapped_column(BigInteger, nullable=False)
    new_xp: Mapped[int] = mapped_column(BigInteger, nullable=False)
    previous_level: Mapped[int] = mapped_column(Integer, nullable=False)
    new_level: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), index=True)
