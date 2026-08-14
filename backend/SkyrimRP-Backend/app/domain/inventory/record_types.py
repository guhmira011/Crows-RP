"""Tipos de record Bethesda inventariáveis (lista central)."""

from __future__ import annotations

from typing import Final

INVENTORY_RECORD_TYPES: Final[frozenset[str]] = frozenset(
    {
        "WEAP",
        "ARMO",
        "ALCH",
        "INGR",
        "MISC",
        "AMMO",
        "BOOK",
        "KEYM",
        "SCRL",
        "SLGM",
        "LIGH",
    }
)

RECORD_TYPE_TO_CATEGORY: Final[dict[str, str]] = {
    "WEAP": "Weapon",
    "ARMO": "Armor",
    "ALCH": "Alchemy",
    "INGR": "Ingredient",
    "MISC": "Misc",
    "AMMO": "Ammo",
    "BOOK": "Book",
    "KEYM": "Key",
    "SCRL": "Scroll",
    "SLGM": "SoulGem",
    "LIGH": "Light",
}

REQUIRED_BASE_ITEMS: Final[frozenset[str]] = frozenset(
    {
        "Skyrim.esm:0000000F",  # Gold
    }
)

DEFAULT_BASE_PLUGINS: Final[tuple[str, ...]] = (
    "Skyrim.esm",
    "Update.esm",
    "Dawnguard.esm",
    "HearthFires.esm",
    "Dragonborn.esm",
)
