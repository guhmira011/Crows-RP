"""Mutações sobre cópias de inventory.entries (formato SkyMP real).

Preserva campos desconhecidos. Nunca reconstrói entries a partir de schema reduzido.
"""

from __future__ import annotations

from copy import deepcopy
from typing import Any

from app.domain.inventory.item_matching import (
    NormalizedItemReference,
    entry_is_equipped,
    matches_inventory_entry,
    total_quantity,
)


class EntryMutationError(Exception):
    def __init__(self, code: str, message: str) -> None:
        self.code = code
        super().__init__(message)


def copy_entries(entries: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    if not entries:
        return []
    return [deepcopy(e) for e in entries if isinstance(e, dict)]


def add_item_to_entries(
    entries: list[dict[str, Any]],
    ref: NormalizedItemReference,
    quantity: int,
) -> tuple[list[dict[str, Any]], int, int]:
    """Retorna (novas_entries, before_qty, after_qty)."""
    if quantity <= 0:
        raise EntryMutationError("INVALID_QUANTITY", "quantity deve ser > 0")
    working = copy_entries(entries)
    before = total_quantity(working, ref)
    merged = False
    for entry in working:
        if matches_inventory_entry(entry, ref, require_unequipped=True):
            entry["count"] = int(entry.get("count") or 0) + quantity
            # Garantir baseId numérico como o engine espera
            entry["baseId"] = ref.base_id
            merged = True
            break
    if not merged:
        new_entry: dict[str, Any] = {"baseId": ref.base_id, "count": int(quantity)}
        if ref.plugin_name:
            new_entry["pluginName"] = ref.plugin_name
        if ref.editor_id:
            new_entry["editorId"] = ref.editor_id
        working.append(new_entry)
    after = total_quantity(working, ref)
    if after != before + quantity:
        raise EntryMutationError("CONFIRMATION_FAILED", "Quantidade após add inconsistente")
    return working, before, after


def remove_item_from_entries(
    entries: list[dict[str, Any]],
    ref: NormalizedItemReference,
    quantity: int,
    *,
    allow_remove_equipped: bool = False,
) -> tuple[list[dict[str, Any]], int, int]:
    """Remoção atômica: se insuficiente, não altera nada."""
    if quantity <= 0:
        raise EntryMutationError("INVALID_QUANTITY", "quantity deve ser > 0")
    working = copy_entries(entries)
    before = total_quantity(working, ref)
    if before < quantity:
        raise EntryMutationError("INSUFFICIENT_QUANTITY", "Quantidade insuficiente")

    removable = 0
    for entry in working:
        if not matches_inventory_entry(entry, ref):
            continue
        if entry_is_equipped(entry) and not allow_remove_equipped:
            continue
        removable += int(entry.get("count") or 0)
    if removable < quantity:
        raise EntryMutationError(
            "INSUFFICIENT_QUANTITY",
            "Quantidade insuficiente em stacks removíveis (itens equipados preservados)",
        )

    remaining = quantity
    # Preferir não-equipadas primeiro
    ordered_indexes = sorted(
        range(len(working)),
        key=lambda i: (1 if entry_is_equipped(working[i]) else 0, i),
    )
    for idx in ordered_indexes:
        if remaining <= 0:
            break
        entry = working[idx]
        if not matches_inventory_entry(entry, ref):
            continue
        if entry_is_equipped(entry) and not allow_remove_equipped:
            continue
        count = int(entry.get("count") or 0)
        take = min(count, remaining)
        remaining -= take
        left = count - take
        if left > 0:
            entry["count"] = left
        else:
            working[idx] = None  # type: ignore[call-overload]

    if remaining > 0:
        raise EntryMutationError("INSUFFICIENT_QUANTITY", "Falha ao alocar remoção")

    result = [e for e in working if e is not None]
    after = total_quantity(result, ref)
    if after != before - quantity:
        raise EntryMutationError("CONFIRMATION_FAILED", "Quantidade após remove inconsistente")
    return result, before, after
