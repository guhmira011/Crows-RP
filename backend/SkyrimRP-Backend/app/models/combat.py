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
    ("spider", "Frostbite Spider", 45, 8),
)

# Templates de dungeon (integration/crows-monsters/config/monsters/templates.json).
DUNGEON_COMBAT_XP_REWARDS: tuple[tuple[str, str, int, int], ...] = (
    ("atronach_flame", "Flame Atronach", 80, 12),
    ("atronach_frost", "Frost Atronach", 110, 14),
    ("atronach_storm", "Storm Atronach", 150, 18),
    ("bear", "Bear", 80, 12),
    ("cave_bear", "Cave Bear", 100, 14),
    ("chaurus", "Chaurus", 80, 12),
    ("chaurus_reaper", "Chaurus Reaper", 120, 15),
    ("draugr", "Draugr", 50, 8),
    ("draugr_deathlord", "Draugr Deathlord", 180, 20),
    ("draugr_restless", "Restless Draugr", 70, 10),
    ("draugr_scourge", "Draugr Scourge", 130, 15),
    ("draugr_wight", "Draugr Wight", 95, 12),
    ("dwarven_centurion", "Dwarven Centurion", 220, 22),
    ("dwarven_sphere", "Dwarven Sphere", 100, 14),
    ("dwarven_sphere_guardian", "Dwarven Sphere Guardian", 140, 16),
    ("dwarven_spider", "Dwarven Spider", 60, 9),
    ("dwarven_spider_guardian", "Dwarven Spider Guardian", 90, 12),
    ("dwarven_spider_worker", "Dwarven Spider Worker", 40, 6),
    ("falmer", "Falmer", 55, 9),
    ("falmer_gloom", "Falmer Gloomlurker", 100, 13),
    ("falmer_night", "Falmer Nightprowler", 130, 15),
    ("falmer_shadow", "Falmer Shadowmaster", 170, 18),
    ("falmer_skulker", "Falmer Skulker", 75, 11),
    ("forsworn", "Forsworn", 50, 8),
    ("frost_troll", "Frost Troll", 150, 18),
    ("giant_spider", "Giant Frostbite Spider", 90, 12),
    ("ice_wolf", "Ice Wolf", 55, 10),
    ("mudcrab", "Mudcrab", 20, 4),
    ("sabre_cat", "Sabre Cat", 90, 12),
    ("skeever", "Skeever", 25, 5),
    ("snow_bear", "Snow Bear", 110, 14),
    ("snow_sabre_cat", "Snowy Sabre Cat", 120, 15),
    ("spider", "Frostbite Spider", 45, 8),
    ("spriggan", "Spriggan", 70, 10),
    ("troll", "Troll", 120, 15),
    ("wolf", "Wolf", 40, 8),
)

# Fallback para qualquer NPC vanilla (base/ref FormDesc) sem regra específica.
# Cobre bandidos/vampiros/fauna ainda não mapeados — SkyMP já filtra os "banidos".
VANILLA_DEFAULT_BASE_XP = 25
VANILLA_DEFAULT_XP_PER_LEVEL = 0
