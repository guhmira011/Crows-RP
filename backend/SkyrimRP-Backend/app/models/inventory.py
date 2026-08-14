"""Models SQLAlchemy do Inventory Service (Fase 1+)."""

from __future__ import annotations

import enum
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import JSON, BigInteger, Boolean, DateTime, Enum, Float, ForeignKey, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import Uuid

from app.database.session import Base

JsonDict = JSON().with_variant(JSONB(), "postgresql")


class InventorySnapshotSourceDb(str, enum.Enum):
    AUTHORITATIVE = "AUTHORITATIVE"
    SKYMP_LIVE = "SKYMP_LIVE"
    CACHED_SNAPSHOT = "CACHED_SNAPSHOT"
    FAKE = "FAKE"
    EMPTY = "EMPTY"


class InventoryTransactionTypeDb(str, enum.Enum):
    ADMIN_GRANT = "ADMIN_GRANT"
    ADMIN_REMOVE = "ADMIN_REMOVE"
    ADMIN_EDIT = "ADMIN_EDIT"
    PLAYER_TRADE = "PLAYER_TRADE"
    TRADE = "TRADE"
    SHOP_PURCHASE = "SHOP_PURCHASE"
    SHOP_SELL = "SHOP_SELL"
    PURCHASE = "PURCHASE"
    SALE = "SALE"
    QUEST_REWARD = "QUEST_REWARD"
    ITEM_PICKED_UP = "ITEM_PICKED_UP"
    ITEM_DROPPED = "ITEM_DROPPED"
    ITEM_CONSUMED = "ITEM_CONSUMED"
    WORLD_PICKUP = "WORLD_PICKUP"
    CONTAINER_TAKE = "CONTAINER_TAKE"
    DUNGEON_REWARD = "DUNGEON_REWARD"
    DROP = "DROP"
    DESTROY = "DESTROY"
    CRAFT = "CRAFT"
    CRAFT_CONSUME = "CRAFT_CONSUME"
    DEATH_DROP = "DEATH_DROP"
    RECONCILIATION = "RECONCILIATION"
    ROLLBACK = "ROLLBACK"
    SYNC_CORRECTION = "SYNC_CORRECTION"


class InventoryTransactionStatusDb(str, enum.Enum):
    PENDING = "PENDING"
    VALIDATING = "VALIDATING"
    QUEUED = "QUEUED"
    RESERVED = "RESERVED"
    APPLYING = "APPLYING"
    APPLIED = "APPLIED"
    FAILED = "FAILED"
    REQUIRES_RECONCILIATION = "REQUIRES_RECONCILIATION"
    ROLLED_BACK = "ROLLED_BACK"
    CANCELLED = "CANCELLED"


class InventoryCommandStatusDb(str, enum.Enum):
    PENDING = "PENDING"
    QUEUED = "QUEUED"
    APPLYING = "APPLYING"
    APPLIED = "APPLIED"
    FAILED = "FAILED"
    DEAD_LETTER = "DEAD_LETTER"
    CANCELLED = "CANCELLED"
    REQUIRES_RECONCILIATION = "REQUIRES_RECONCILIATION"


class InventoryItemCatalog(Base):
    __tablename__ = "item_catalog"
    __table_args__ = (UniqueConstraint("base_id", "plugin_name", name="uq_item_catalog_base_plugin"),)

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    base_id: Mapped[int] = mapped_column(BigInteger, nullable=False, index=True)
    plugin_name: Mapped[str] = mapped_column(String(128), nullable=False, default="Skyrim.esm")
    editor_id: Mapped[str | None] = mapped_column(String(128), nullable=True, index=True)
    display_name: Mapped[str] = mapped_column(String(256), nullable=False)
    item_type: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    weight: Mapped[float | None] = mapped_column(Float, nullable=True)
    base_value: Mapped[int | None] = mapped_column(Integer, nullable=True)
    stackable: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    max_stack: Mapped[int | None] = mapped_column(Integer, nullable=True)
    tradable: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    sellable: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    droppable: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    buyable: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    quest_item: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    admin_only: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    canonical_id: Mapped[str | None] = mapped_column(String(160), nullable=True, unique=True, index=True)
    allowed_sources: Mapped[list[Any] | None] = mapped_column(JsonDict, nullable=True)
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDict, nullable=True)
    discovered: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    record_type: Mapped[str | None] = mapped_column(String(16), nullable=True, index=True)
    local_form_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    catalog_generation: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class InventorySnapshotRow(Base):
    __tablename__ = "inventory_snapshots"

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    character_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("characters.id", ondelete="CASCADE"), nullable=False, index=True
    )
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    source: Mapped[InventorySnapshotSourceDb] = mapped_column(
        Enum(InventorySnapshotSourceDb, name="inventory_snapshot_source"),
        nullable=False,
    )
    profile_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    actor_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    items_json: Mapped[list[Any] | dict[str, Any]] = mapped_column(JsonDict, nullable=False, default=list)
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDict, nullable=True)
    captured_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class InventoryTransactionRow(Base):
    __tablename__ = "inventory_transactions"

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    transaction_type: Mapped[InventoryTransactionTypeDb] = mapped_column(
        Enum(InventoryTransactionTypeDb, name="inventory_transaction_type"),
        nullable=False,
        index=True,
    )
    status: Mapped[InventoryTransactionStatusDb] = mapped_column(
        Enum(InventoryTransactionStatusDb, name="inventory_transaction_status"),
        nullable=False,
        index=True,
    )
    source_character_id: Mapped[UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("characters.id", ondelete="SET NULL"), nullable=True, index=True
    )
    target_character_id: Mapped[UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("characters.id", ondelete="SET NULL"), nullable=True, index=True
    )
    created_by_type: Mapped[str] = mapped_column(String(32), nullable=False)
    created_by_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    source_type: Mapped[str | None] = mapped_column(String(64), nullable=True)
    source_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    destination_type: Mapped[str | None] = mapped_column(String(64), nullable=True)
    destination_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    idempotency_key: Mapped[str] = mapped_column(String(128), nullable=False, unique=True, index=True)
    payload_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    correlation_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDict, nullable=True)
    error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    applied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    committed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    items: Mapped[list["InventoryTransactionItemRow"]] = relationship(
        "InventoryTransactionItemRow",
        back_populates="transaction",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class InventoryTransactionItemRow(Base):
    __tablename__ = "inventory_transaction_items"

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    transaction_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("inventory_transactions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    base_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    plugin_name: Mapped[str | None] = mapped_column(String(128), nullable=True)
    editor_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    instance_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    operation: Mapped[str] = mapped_column(String(32), nullable=False)
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDict, nullable=True)

    transaction: Mapped["InventoryTransactionRow"] = relationship(
        "InventoryTransactionRow",
        back_populates="items",
    )


class InventoryCommandRow(Base):
    __tablename__ = "inventory_commands"

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    character_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("characters.id", ondelete="CASCADE"), nullable=False, index=True
    )
    transaction_id: Mapped[UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("inventory_transactions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    status: Mapped[InventoryCommandStatusDb] = mapped_column(
        Enum(InventoryCommandStatusDb, name="inventory_command_status"),
        nullable=False,
        index=True,
    )
    payload_json: Mapped[dict[str, Any]] = mapped_column(JsonDict, nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    max_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=5)
    next_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    last_error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    applied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class InventoryReservationRow(Base):
    __tablename__ = "inventory_reservations"

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    character_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("characters.id", ondelete="CASCADE"), nullable=False, index=True
    )
    transaction_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("inventory_transactions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    base_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    instance_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDict, nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class InventoryAuditLogRow(Base):
    __tablename__ = "inventory_audit_logs"

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    character_id: Mapped[UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("characters.id", ondelete="SET NULL"), nullable=True, index=True
    )
    transaction_id: Mapped[UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("inventory_transactions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    correlation_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    actor_account_id: Mapped[UUID | None] = mapped_column(Uuid(as_uuid=True), nullable=True, index=True)
    command_id: Mapped[UUID | None] = mapped_column(Uuid(as_uuid=True), nullable=True, index=True)
    profile_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    actor_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    action: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    operation: Mapped[str | None] = mapped_column(String(32), nullable=True)
    created_by_type: Mapped[str | None] = mapped_column(String(32), nullable=True)
    created_by_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    ip_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    base_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    requested_quantity: Mapped[int | None] = mapped_column(Integer, nullable=True)
    previous_quantity: Mapped[int | None] = mapped_column(Integer, nullable=True)
    current_quantity: Mapped[int | None] = mapped_column(Integer, nullable=True)
    status: Mapped[str | None] = mapped_column(String(64), nullable=True)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDict, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

class InventoryReconciliationRow(Base):
    __tablename__ = 'inventory_reconciliations'

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    character_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey('characters.id', ondelete='CASCADE'), nullable=False, index=True
    )
    status: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    severity: Mapped[str] = mapped_column(String(16), nullable=False, default='INFO')
    live_revision: Mapped[int | None] = mapped_column(Integer, nullable=True)
    snapshot_revision: Mapped[int | None] = mapped_column(Integer, nullable=True)
    live_inventory_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    snapshot_inventory_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    triggered_by_type: Mapped[str | None] = mapped_column(String(32), nullable=True)
    triggered_by_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    correlation_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    resolution: Mapped[str | None] = mapped_column(String(64), nullable=True)
    resolution_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    resolved_by: Mapped[str | None] = mapped_column(String(64), nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDict, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class InventoryReconciliationItemRow(Base):
    __tablename__ = 'inventory_reconciliation_items'

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    reconciliation_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey('inventory_reconciliations.id', ondelete='CASCADE'),
        nullable=False,
        index=True,
    )
    base_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    plugin_name: Mapped[str | None] = mapped_column(String(128), nullable=True)
    editor_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    divergence_type: Mapped[str] = mapped_column(String(64), nullable=False)
    snapshot_quantity: Mapped[int | None] = mapped_column(Integer, nullable=True)
    live_quantity: Mapped[int | None] = mapped_column(Integer, nullable=True)
    expected_quantity: Mapped[int | None] = mapped_column(Integer, nullable=True)
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDict, nullable=True)


class CharacterInventoryEntry(Base):
    """Inventário autoritativo do personagem (fonte da verdade)."""

    __tablename__ = "character_inventory_entries"
    __table_args__ = (
        UniqueConstraint("character_id", "canonical_item_id", name="uq_character_inventory_item"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    character_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("characters.id", ondelete="CASCADE"), nullable=False, index=True
    )
    canonical_item_id: Mapped[str] = mapped_column(String(160), nullable=False, index=True)
    base_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    plugin_name: Mapped[str] = mapped_column(String(128), nullable=False, default="Skyrim.esm")
    editor_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    reserved_quantity: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDict, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ContainerLootGenerationRow(Base):
    """Geração ativa de loot de dungeon — takes de gerações anteriores falham STALE_GENERATION."""

    __tablename__ = "container_loot_generations"
    __table_args__ = (
        UniqueConstraint("dungeon_id", "generation", name="uq_container_loot_generation"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    dungeon_id: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    generation: Mapped[int] = mapped_column(Integer, nullable=False)
    loot_seed: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="ACTIVE", index=True)
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDict, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    superseded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ContainerLootEntry(Base):
    """Estado server-side do conteúdo gerado em um container de dungeon."""

    __tablename__ = "container_loot_entries"
    __table_args__ = (
        UniqueConstraint(
            "dungeon_id",
            "generation",
            "container_id",
            "canonical_item_id",
            name="uq_container_loot_item",
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    dungeon_id: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    generation: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    container_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    loot_seed: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    canonical_item_id: Mapped[str] = mapped_column(String(160), nullable=False)
    base_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    plugin_name: Mapped[str] = mapped_column(String(128), nullable=False, default="Skyrim.esm")
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    remaining_quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDict, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
