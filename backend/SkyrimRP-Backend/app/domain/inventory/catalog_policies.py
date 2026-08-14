"""Políticas padrão por record type para o catálogo efetivo."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from app.domain.inventory.record_types import INVENTORY_RECORD_TYPES


@dataclass(frozen=True, slots=True)
class RecordTypePolicy:
    enabled: bool = True
    tradeable: bool = True
    droppable: bool = True
    sellable: bool = True
    buyable: bool = True
    stackable: bool = True


DEFAULT_POLICIES: dict[str, RecordTypePolicy] = {
    "WEAP": RecordTypePolicy(stackable=False),
    "ARMO": RecordTypePolicy(stackable=False),
    "ALCH": RecordTypePolicy(stackable=True),
    "INGR": RecordTypePolicy(stackable=True),
    "MISC": RecordTypePolicy(stackable=True),
    "AMMO": RecordTypePolicy(stackable=True),
    "BOOK": RecordTypePolicy(stackable=False),
    "KEYM": RecordTypePolicy(tradeable=False, droppable=False, sellable=False, stackable=True),
    "SCRL": RecordTypePolicy(stackable=True),
    "SLGM": RecordTypePolicy(stackable=True),
    "LIGH": RecordTypePolicy(stackable=False),
}


def policy_for(record_type: str) -> RecordTypePolicy:
    return DEFAULT_POLICIES.get(record_type, RecordTypePolicy(enabled=False))


def apply_quest_item_policy(flags: dict[str, Any]) -> dict[str, Any]:
    out = dict(flags)
    if out.get("quest_item") or out.get("questItem"):
        out["tradeable"] = False
        out["tradable"] = False
        out["droppable"] = False
        out["sellable"] = False
        out["buyable"] = False
    return out


def assert_known_record_type(record_type: str) -> None:
    if record_type not in INVENTORY_RECORD_TYPES:
        raise ValueError(f"unknown inventory record type: {record_type}")
