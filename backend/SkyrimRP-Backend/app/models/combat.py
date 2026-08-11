"""Recompensas de XP de combate (templates Crows + forms vanilla)."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, DateTime, Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database.session import Base


class CombatXpRewardRow(Base):
    """XP base + escala por nível. template_id (Crows) e/ou base_form_desc (vanilla)."""

    __tablename__ = "combat_xp_rewards"

    template_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    display_name: Mapped[str | None] = mapped_column(String(128), nullable=True)
    base_form_desc: Mapped[str | None] = mapped_column(String(128), nullable=True, unique=True)
    base_xp: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    xp_per_level: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class CombatXpReferenceOverrideRow(Base):
    """Override de XP por reference FormDesc (boss / NPC específico)."""

    __tablename__ = "combat_xp_reference_overrides"

    reference_form_desc: Mapped[str] = mapped_column(String(128), primary_key=True)
    display_name: Mapped[str | None] = mapped_column(String(128), nullable=True)
    base_xp: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    xp_per_level: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


# Seed canônico Crows (templates); vanilla forms vêm das migrations 0010+
DEFAULT_COMBAT_XP_REWARDS: tuple[tuple[str, str, int, int], ...] = (
    ("wolf", "Wolf", 40, 8),
    ("skeever", "Skeever", 25, 5),
    ("mudcrab", "Mudcrab", 20, 4),
    ("spider", "Frostbite Spider", 500, 0),  # testes: 500 XP fixo
)

# Fallback para qualquer NPC vanilla (base/ref FormDesc) sem regra específica.
# Cobre bandidos/vampiros/fauna ainda não mapeados — SkyMP já filtra os "banidos".
VANILLA_DEFAULT_BASE_XP = 25
VANILLA_DEFAULT_XP_PER_LEVEL = 0
