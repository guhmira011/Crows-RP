from __future__ import annotations

import enum
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import JSON, BigInteger, DateTime, Enum, Float, ForeignKey, Identity, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import Uuid

from app.database.session import Base

JsonDict = JSON().with_variant(JSONB(), "postgresql")


class AccountStatus(str, enum.Enum):
    active = "active"
    disabled = "disabled"
    banned = "banned"
    pending = "pending"


class RefreshSessionStatus(str, enum.Enum):
    active = "active"
    revoked = "revoked"
    expired = "expired"


class CharacterStatus(str, enum.Enum):
    active = "active"
    dead = "dead"
    archived = "archived"
    banned = "banned"


class GameTicketStatus(str, enum.Enum):
    pending = "pending"
    consumed = "consumed"
    expired = "expired"
    invalidated = "invalidated"


class Account(Base):
    __tablename__ = "accounts"

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[AccountStatus] = mapped_column(
        Enum(AccountStatus, name="account_status"), nullable=False, default=AccountStatus.active
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    failed_login_attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    refresh_sessions: Mapped[list[RefreshSession]] = relationship(back_populates="account")
    characters: Mapped[list[Character]] = relationship(back_populates="account")


class RefreshSession(Base):
    __tablename__ = "refresh_sessions"

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    account_id: Mapped[UUID] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str | None] = mapped_column(Text, nullable=True)
    refresh_token_hash: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    status: Mapped[RefreshSessionStatus] = mapped_column(
        Enum(RefreshSessionStatus, name="refresh_session_status"),
        nullable=False,
        default=RefreshSessionStatus.active,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    refresh_expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ip_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    user_agent_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    selected_character_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("characters.id", ondelete="SET NULL"), nullable=True
    )

    account: Mapped[Account] = relationship(back_populates="refresh_sessions")


class Character(Base):
    __tablename__ = "characters"
    __table_args__ = (UniqueConstraint("account_id", "slot_number", name="uq_character_account_slot"),)

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    account_id: Mapped[UUID] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    slot_number: Mapped[int] = mapped_column(Integer, nullable=False)
    name: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    status: Mapped[CharacterStatus] = mapped_column(
        Enum(CharacterStatus, name="character_status"), nullable=False, default=CharacterStatus.active
    )
    race: Mapped[str] = mapped_column(String(64), default="Nord", nullable=False)
    sex: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    appearance_data: Mapped[dict[str, Any] | None] = mapped_column(JsonDict, nullable=True)
    last_world_or_cell: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    last_position_x: Mapped[float | None] = mapped_column(Float, nullable=True)
    last_position_y: Mapped[float | None] = mapped_column(Float, nullable=True)
    last_position_z: Mapped[float | None] = mapped_column(Float, nullable=True)
    last_angle_x: Mapped[float | None] = mapped_column(Float, nullable=True)
    last_angle_y: Mapped[float | None] = mapped_column(Float, nullable=True)
    last_angle_z: Mapped[float | None] = mapped_column(Float, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    last_played_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    account: Mapped[Account] = relationship(back_populates="characters")
    engine_profile: Mapped[EngineProfile | None] = relationship(back_populates="character", uselist=False)


class EngineProfile(Base):
    """Mapeamento interno profileId ↔ characterId — só Adapter."""

    __tablename__ = "engine_profiles"

    profile_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    character_id: Mapped[UUID] = mapped_column(
        ForeignKey("characters.id", ondelete="CASCADE"), unique=True, nullable=False
    )
    server_id: Mapped[str] = mapped_column(String(128), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    character: Mapped[Character] = relationship(back_populates="engine_profile")


class GameTicket(Base):
    __tablename__ = "game_tickets"

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    account_id: Mapped[UUID] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    character_id: Mapped[UUID] = mapped_column(ForeignKey("characters.id", ondelete="CASCADE"), index=True)
    ticket_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    status: Mapped[GameTicketStatus] = mapped_column(
        Enum(GameTicketStatus, name="game_ticket_status"),
        nullable=False,
        default=GameTicketStatus.pending,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    server_id: Mapped[str] = mapped_column(String(128), nullable=False)


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    account_id: Mapped[UUID | None] = mapped_column(Uuid(as_uuid=True), nullable=True, index=True)
    character_id: Mapped[UUID | None] = mapped_column(Uuid(as_uuid=True), nullable=True, index=True)
    session_id: Mapped[UUID | None] = mapped_column(Uuid(as_uuid=True), nullable=True)
    event_type: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    result: Mapped[str] = mapped_column(String(32), nullable=False)
    ip_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDict, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


# RBAC / admin (imported for Alembic metadata)
from app.models.rbac import (  # noqa: E402
    AccountRole,
    AdminAction,
    Permission,
    Punishment,
    PunishmentStatus,
    PunishmentType,
    Report,
    ReportStatus,
    Role,
    RolePermission,
    ServerPolicy,
)

# Inventory Service (imported for Alembic / create_all)
from app.models.inventory import (  # noqa: E402
    CharacterInventoryEntry,
    ContainerLootEntry,
    ContainerLootGenerationRow,
    InventoryAuditLogRow,
    InventoryCommandRow,
    InventoryItemCatalog,
    InventoryReconciliationItemRow,
    InventoryReconciliationRow,
    InventoryReservationRow,
    InventorySnapshotRow,
    InventoryTransactionItemRow,
    InventoryTransactionRow,
)

# Progression Service (imported for Alembic / create_all)
from app.models.progression import (  # noqa: E402
    CharacterProgressionRow,
    LevelProgressionRow,
    XpTransactionRow,
)

# Combat XP rewards
from app.models.combat import CombatXpRewardRow, CombatXpReferenceOverrideRow  # noqa: E402

# Trade System
from app.models.trade import (  # noqa: E402
    TradeActiveLockRow,
    TradeOfferItemRow,
    TradeParticipantRow,
    TradeSessionRow,
)
from app.models.party import PartyInviteRow, PartyMemberRow, PartyRow  # noqa: E402
from app.models.economy import (  # noqa: E402
    CharacterWallet,
    EconomyTransaction,
    EconomyTransactionType,
)

__all__ = [
    "Account",
    "AccountRole",
    "AccountStatus",
    "AdminAction",
    "AuditLog",
    "Character",
    "CharacterInventoryEntry",
    "CharacterProgressionRow",
    "CharacterStatus",
    "CombatXpRewardRow",
    "CombatXpReferenceOverrideRow",
    "ContainerLootEntry",
    "ContainerLootGenerationRow",
    "EngineProfile",
    "LevelProgressionRow",
    "GameTicket",
    "GameTicketStatus",
    "InventoryAuditLogRow",
    "InventoryCommandRow",
    "InventoryItemCatalog",
    "InventoryReconciliationItemRow",
    "InventoryReconciliationRow",
    "InventoryReservationRow",
    "InventorySnapshotRow",
    "InventoryTransactionItemRow",
    "InventoryTransactionRow",
    "JsonDict",
    "TradeActiveLockRow",
    "TradeOfferItemRow",
    "TradeParticipantRow",
    "TradeSessionRow",
    "PartyInviteRow",
    "PartyMemberRow",
    "PartyRow",
    "Permission",
    "Punishment",
    "PunishmentStatus",
    "PunishmentType",
    "RefreshSession",
    "RefreshSessionStatus",
    "Report",
    "ReportStatus",
    "Role",
    "RolePermission",
    "ServerPolicy",
    "XpTransactionRow",
    "CharacterWallet",
    "EconomyTransaction",
    "EconomyTransactionType",
]
