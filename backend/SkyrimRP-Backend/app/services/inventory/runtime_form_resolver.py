"""Runtime FormID resolver: canonical ↔ load-order-prefixed FormID."""

from __future__ import annotations

from dataclasses import dataclass, field

from app.domain.inventory.item_matching import (
    DEFAULT_PLUGIN,
    canonical_item_id,
    local_form_id,
    parse_canonical_item_id,
)


@dataclass(slots=True)
class RuntimeFormResolver:
    """Resolve identidade canônica usando load order real (sem índices hardcoded).

    Light plugins (ESL / ESP-ESL) ocupam o slot FE: o índice FE no load order
    é o prefixo; o local form id permanece nos bits inferiores (Mutagen FormKey.ID).
    """

    load_order: list[str] = field(default_factory=list)
    _plugin_to_index: dict[str, int] = field(default_factory=dict, init=False, repr=False)
    _index_to_plugin: dict[int, str] = field(default_factory=dict, init=False, repr=False)

    def __post_init__(self) -> None:
        self.set_load_order(self.load_order)

    def set_load_order(self, plugins: list[str]) -> None:
        cleaned = [p.strip() for p in plugins if isinstance(p, str) and p.strip()]
        self.load_order = cleaned
        self._plugin_to_index = {}
        self._index_to_plugin = {}
        for idx, name in enumerate(cleaned):
            key = name.lower()
            # Full path → basename
            if "/" in name or "\\" in name:
                base = name.replace("\\", "/").rsplit("/", 1)[-1]
                key = base.lower()
                name = base
            self._plugin_to_index[key] = idx
            self._index_to_plugin[idx] = name
            self.load_order[idx] = name

    def plugin_index(self, plugin_name: str) -> int | None:
        return self._plugin_to_index.get((plugin_name or "").strip().lower())

    def resolve(self, canonical_id: str) -> int:
        """canonical → runtime FormID (com byte de load order)."""
        plugin, local = parse_canonical_item_id(canonical_id)
        idx = self.plugin_index(plugin)
        if idx is None:
            raise KeyError(f"plugin não está no load order: {plugin}")
        local_masked = local_form_id(local)
        # ESL slot FE: indices >= 0xFE use light form space; Mutagen already stores local id.
        if idx >= 0xFE:
            return (0xFE << 24) | (local_masked & 0x00000FFF)
        return ((idx & 0xFF) << 24) | (local_masked & 0x00FFFFFF)

    def reverse(self, runtime_base_id: int) -> str:
        """runtime FormID → canonical id (quando o plugin está no load order)."""
        rid = int(runtime_base_id)
        idx = (rid >> 24) & 0xFF
        if idx == 0xFE:
            local = rid & 0x00000FFF
            # Prefer the first FE-slot plugin if multiple light plugins — caller should
            # pass FormDesc with plugin when ambiguous. Fallback: FE index plugin.
            plugin = self._index_to_plugin.get(0xFE) or self._find_light_plugin()
            if not plugin:
                raise KeyError("nenhum light plugin no load order para FE runtime id")
            return canonical_item_id(plugin, local)
        plugin = self._index_to_plugin.get(idx)
        if not plugin:
            raise KeyError(f"índice de load order desconhecido: {idx}")
        return canonical_item_id(plugin, rid & 0x00FFFFFF)

    def _find_light_plugin(self) -> str | None:
        for name in self.load_order:
            lower = name.lower()
            if lower.endswith(".esl"):
                return name
        return None

    def resolve_or_local(self, canonical_id: str) -> int:
        """Resolve runtime; se plugin ausente, devolve só o local form id."""
        try:
            return self.resolve(canonical_id)
        except KeyError:
            _, local = parse_canonical_item_id(canonical_id)
            return local_form_id(local)


def load_order_from_plugin_basenames(entries: list[str]) -> list[str]:
    """Normaliza entradas de load order (paths absolutos → basename)."""
    out: list[str] = []
    for raw in entries:
        name = str(raw or "").strip()
        if not name:
            continue
        if "/" in name or "\\" in name:
            name = name.replace("\\", "/").rsplit("/", 1)[-1]
        out.append(name)
    return out


__all__ = [
    "DEFAULT_PLUGIN",
    "RuntimeFormResolver",
    "load_order_from_plugin_basenames",
]
