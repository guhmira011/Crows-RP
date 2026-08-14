"""Normalização e comparação centralizada de referências de item."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

DEFAULT_PLUGIN = "Skyrim.esm"


@dataclass(frozen=True, slots=True)
class NormalizedItemReference:
    base_id: int
    plugin_name: str | None = None
    editor_id: str | None = None

    @property
    def plugin(self) -> str:
        return self.plugin_name or DEFAULT_PLUGIN

    @property
    def local_form_id(self) -> int:
        return local_form_id(self.base_id)

    @property
    def canonical_id(self) -> str:
        return canonical_item_id(self.plugin_name, self.base_id)

    def as_dict(self) -> dict[str, Any]:
        return {
            "baseId": self.base_id,
            "pluginName": self.plugin,
            "editorId": self.editor_id,
            "canonicalId": self.canonical_id,
        }


def local_form_id(base_id: int) -> int:
    """FormID local (sem load order) — 24 bits inferiores."""
    return int(base_id) & 0x00FFFFFF


def canonical_item_id(plugin_name: str | None, base_id: int) -> str:
    """Representação estável: Plugin.esm:00XXXXXX."""
    plugin = (plugin_name or DEFAULT_PLUGIN).strip() or DEFAULT_PLUGIN
    return f"{plugin}:{local_form_id(base_id):08X}"


def parse_canonical_item_id(value: str) -> tuple[str, int]:
    """Aceita `Skyrim.esm:000139B9` ou formDesc SkyMP `139b9:Skyrim.esm`."""
    text = str(value or "").strip()
    if not text:
        raise ValueError("item id vazio")
    if ":" not in text:
        return DEFAULT_PLUGIN, coerce_base_id(text)
    left, right = text.split(":", 1)
    left, right = left.strip(), right.strip()
    if _looks_like_plugin(left):
        return left, coerce_base_id(right)
    if _looks_like_plugin(right):
        return right, coerce_base_id(left)
    return DEFAULT_PLUGIN, coerce_base_id(text)


def _looks_like_plugin(value: str) -> bool:
    lower = value.lower()
    return lower.endswith(".esm") or lower.endswith(".esp") or lower.endswith(".esl")


def normalize_item_id(
    *,
    base_id: Any = None,
    plugin_name: str | None = None,
    canonical_id: str | None = None,
    form_desc: str | None = None,
) -> str:
    """Único ponto de normalização de identidade de item."""
    if canonical_id:
        plugin, local = parse_canonical_item_id(canonical_id)
        return canonical_item_id(plugin, local)
    if form_desc:
        plugin, local = parse_canonical_item_id(form_desc)
        return canonical_item_id(plugin_name or plugin, local)
    return canonical_item_id(plugin_name, coerce_base_id(base_id))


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
    base_id: Any = None,
    plugin_name: str | None = None,
    editor_id: str | None = None,
    canonical_id: str | None = None,
    form_desc: str | None = None,
) -> NormalizedItemReference:
    plugin = plugin_name.strip() if isinstance(plugin_name, str) and plugin_name.strip() else None
    editor = editor_id.strip() if isinstance(editor_id, str) and editor_id.strip() else None
    if canonical_id or form_desc:
        parsed_plugin, parsed_base = parse_canonical_item_id(str(canonical_id or form_desc))
        plugin = plugin or parsed_plugin
        if base_id is None:
            base_id = parsed_base
    return NormalizedItemReference(
        base_id=coerce_base_id(base_id),
        plugin_name=plugin or DEFAULT_PLUGIN,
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
