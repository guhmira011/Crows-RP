"""Tipos de contrato entre domínio e adapters de jogo."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass(slots=True)
class GameItemReference:
    base_id: int
    plugin_name: str | None = None
    editor_id: str | None = None
    instance_id: str | None = None


@dataclass(slots=True)
class GameItemMutation:
    base_id: int
    quantity: int
    plugin_name: str | None = None
    editor_id: str | None = None
    instance_id: str | None = None
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass(slots=True)
class GameItemInstanceChanges:
    health: float | None = None
    enchantment_id: int | None = None
    name: str | None = None
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass(slots=True)
class GameInventoryEntry:
    base_id: int
    count: int
    worn: bool = False
    worn_left: bool = False
    health: float | None = None
    enchantment_id: int | None = None
    name: str | None = None
    extra: dict[str, Any] = field(default_factory=dict)


@dataclass(slots=True)
class GameInventorySnapshot:
    player_id: int
    """player_id = profileId SkyMP (não UUID de personagem)."""

    entries: list[GameInventoryEntry]
    actor_id: int | None = None
    online: bool = True
    raw: dict[str, Any] = field(default_factory=dict)


@dataclass(slots=True)
class GameMutationResult:
    success: bool
    previous_quantity: int | None = None
    current_quantity: int | None = None
    error_code: str | None = None
    error_message: str | None = None
    entries: list[GameInventoryEntry] = field(default_factory=list)
