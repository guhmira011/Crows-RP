"""Normalização e comparação centralizada de referências de item."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True, slots=True)
class NormalizedItemReference:
    base_id: int
    plugin_name: str | None = None
    editor_id: str | None = None

    def as_dict(self) -> dict[str, Any]:
        return {
            "baseId": self.base_id,
            "pluginName": self.plugin_name,
            "editorId": self.editor_id,
        }


def coerce_base_id(value: Any) -> int:
    """Aceita int, str decimal ou hex (0x / puro)."""
    if value is None:
        raise ValueError("baseId ausente")
    if isinstance(value, bool):
        raise ValueError("baseId inválido")
    if isinstance(value, int):
        if value <= 0:
            raise ValueError("baseId deve ser > 0")
        return value
    text = str(value).strip()
    if not text:
        raise ValueError("baseId vazio")
    if text.lower().startswith("0x"):
        parsed = int(text, 16)
    elif all(c in "0123456789abcdefABCDEF" for c in text) and any(c in "abcdefABCDEF" for c in text):
        parsed = int(text, 16)
    else:
        parsed = int(text, 10)
    if parsed <= 0:
        raise ValueError("baseId deve ser > 0")
    return parsed


def normalize_item_reference(
    *,
    base_id: Any,
    plugin_name: str | None = None,
    editor_id: str | None = None,
) -> NormalizedItemReference:
    plugin = plugin_name.strip() if isinstance(plugin_name, str) and plugin_name.strip() else None
    editor = editor_id.strip() if isinstance(editor_id, str) and editor_id.strip() else None
    return NormalizedItemReference(
        base_id=coerce_base_id(base_id),
        plugin_name=plugin,
        editor_id=editor,
    )


def entry_base_id(entry: dict[str, Any]) -> int | None:
    raw = entry.get("baseId", entry.get("base_id"))
    if raw is None:
        return None
    try:
        return coerce_base_id(raw)
    except (TypeError, ValueError):
        return None


def entry_is_equipped(entry: dict[str, Any]) -> bool:
    return bool(entry.get("worn") or entry.get("wornLeft"))


def matches_inventory_entry(
    entry: dict[str, Any],
    ref: NormalizedItemReference,
    *,
    require_unequipped: bool = False,
) -> bool:
    """Compara entry SkyMP com referência normalizada.

    Formato real observado no Crows/SkyMP:
    `{ baseId: number, count: number, worn?, wornLeft?, health?, enchantmentId?, name?, ... }`

    pluginName/editorId geralmente NÃO vêm nas entries do engine; quando ausentes
    na entry, a comparação usa apenas baseId.
    """
    bid = entry_base_id(entry)
    if bid is None or bid != ref.base_id:
        return False
    if require_unequipped and entry_is_equipped(entry):
        return False
    entry_plugin = entry.get("pluginName") or entry.get("plugin_name")
    if ref.plugin_name and entry_plugin and str(entry_plugin) != ref.plugin_name:
        return False
    entry_editor = entry.get("editorId") or entry.get("editor_id")
    if ref.editor_id and entry_editor and str(entry_editor) != ref.editor_id:
        return False
    return True


def total_quantity(entries: list[dict[str, Any]], ref: NormalizedItemReference) -> int:
    total = 0
    for entry in entries:
        if not matches_inventory_entry(entry, ref):
            continue
        try:
            total += int(entry.get("count") or 0)
        except (TypeError, ValueError):
            continue
    return total
