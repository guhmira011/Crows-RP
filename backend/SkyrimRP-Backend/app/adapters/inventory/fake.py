"""FakeGameInventoryAdapter — mutações in-process com get→mutate→set→confirm."""

from __future__ import annotations

from copy import deepcopy
from typing import Any

from app.domain.inventory.capabilities import InventoryCapabilities
from app.domain.inventory.item_matching import normalize_item_reference, total_quantity
from app.domain.inventory.types import (
    GameInventoryEntry,
    GameInventorySnapshot,
    GameItemInstanceChanges,
    GameItemMutation,
    GameItemReference,
    GameMutationResult,
)
from app.services.inventory.entry_ops import (
    EntryMutationError,
    add_item_to_entries,
    copy_entries,
    remove_item_from_entries,
)


def _entries_to_dicts(entries: list[GameInventoryEntry]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for e in entries:
        d: dict[str, Any] = {"baseId": e.base_id, "count": e.count}
        if e.worn:
            d["worn"] = True
        if e.worn_left:
            d["wornLeft"] = True
        if e.health is not None:
            d["health"] = e.health
        if e.enchantment_id is not None:
            d["enchantmentId"] = e.enchantment_id
        if e.name:
            d["name"] = e.name
        if e.extra:
            d.update(e.extra)
        out.append(d)
    return out


def _dicts_to_entries(rows: list[dict[str, Any]]) -> list[GameInventoryEntry]:
    entries: list[GameInventoryEntry] = []
    known = {"baseId", "count", "worn", "wornLeft", "health", "enchantmentId", "name", "base_id"}
    for row in rows:
        try:
            base_id = int(row.get("baseId") or row.get("base_id") or 0)
            count = int(row.get("count") or 0)
        except (TypeError, ValueError):
            continue
        if base_id <= 0 or count <= 0:
            continue
        extra = {k: v for k, v in row.items() if k not in known}
        entries.append(
            GameInventoryEntry(
                base_id=base_id,
                count=count,
                worn=bool(row.get("worn")),
                worn_left=bool(row.get("wornLeft")),
                health=float(row["health"]) if row.get("health") is not None else None,
                enchantment_id=int(row["enchantmentId"]) if row.get("enchantmentId") is not None else None,
                name=str(row["name"]) if row.get("name") else None,
                extra=extra,
            )
        )
    return entries


class FakeGameInventoryAdapter:
    """Inventário em memória por profileId (player_id)."""

    def __init__(self) -> None:
        self._inventories: dict[int, list[dict[str, Any]]] = {}
        self._online: set[int] = set()
        self._fail_next: str | None = None
        self._fail_mode: str | None = None  # timeout_after_write | divergent_confirm | lost_response
        self._fail_mode_for: dict[int, str] = {}
        self._actor_resolution_count: dict[int, int] = {}
        self.add_calls: list[tuple[int, GameItemMutation]] = []
        self.remove_calls: list[tuple[int, GameItemMutation]] = []
        self.last_actor_ids: dict[int, int] = {}

    def seed(
        self,
        player_id: int,
        entries: list[GameInventoryEntry] | list[dict[str, Any]],
        *,
        online: bool = True,
    ) -> None:
        if entries and isinstance(entries[0], GameInventoryEntry):
            self._inventories[player_id] = _entries_to_dicts(entries)  # type: ignore[arg-type]
        else:
            self._inventories[player_id] = copy_entries(entries)  # type: ignore[arg-type]
        if online:
            self._online.add(player_id)
        else:
            self._online.discard(player_id)

    def set_online(self, player_id: int, online: bool) -> None:
        if online:
            self._online.add(player_id)
        else:
            self._online.discard(player_id)

    def fail_next(self, error_code: str = "SKYMP_FAILURE") -> None:
        self._fail_next = error_code
        self._fail_mode = None

    def simulate_timeout_after_write(self) -> None:
        self._fail_mode = "timeout_after_write"
        self._fail_next = None

    def simulate_timeout_after_write_for(self, player_id: int) -> None:
        """Falha a projection só deste player (teste A OK / B FAIL)."""
        self._fail_mode_for[int(player_id)] = "timeout_after_write"

    def simulate_lost_response_after_write(self) -> None:
        self._fail_mode = "lost_response"
        self._fail_next = None

    def simulate_divergent_confirm(self) -> None:
        self._fail_mode = "divergent_confirm"
        self._fail_next = None

    def get_capabilities(self) -> InventoryCapabilities:
        return InventoryCapabilities(
            can_list_inventory=True,
            can_get_item_count=True,
            can_add_item=True,
            can_remove_item=True,
            can_update_item_instance=False,
            can_detect_equipped=True,
            can_detect_item_events=False,
            can_query_offline=True,
            notes=(
                "Fake adapter em memória.",
                "add_base_item/remove_base_item são capacidades lógicas Crows (get+set), não APIs nativas ScampServer.",
            ),
        )

    def _resolve_actor(self, player_id: int) -> int:
        """Simula resolução fresca de actorId (não reutiliza sessão anterior)."""
        count = self._actor_resolution_count.get(player_id, 0) + 1
        self._actor_resolution_count[player_id] = count
        actor_id = 0xFF000000 + (player_id % 0xFFFF) + count
        self.last_actor_ids[player_id] = actor_id
        return actor_id

    async def get_inventory(self, player_id: int) -> GameInventorySnapshot:
        if player_id not in self._online:
            return GameInventorySnapshot(
                player_id=player_id,
                entries=[],
                actor_id=None,
                online=False,
                raw={"error": "PLAYER_OFFLINE"},
            )
        actor_id = self._resolve_actor(player_id)
        entries = _dicts_to_entries(self._inventories.get(player_id, []))
        return GameInventorySnapshot(
            player_id=player_id,
            entries=deepcopy(entries),
            actor_id=actor_id,
            online=True,
            raw={"entries": copy_entries(self._inventories.get(player_id, []))},
        )

    async def get_item_count(self, player_id: int, item: GameItemReference) -> int:
        snap = await self.get_inventory(player_id)
        ref = normalize_item_reference(base_id=item.base_id, plugin_name=item.plugin_name, editor_id=item.editor_id)
        return total_quantity(_entries_to_dicts(snap.entries), ref)

    async def add_item(self, player_id: int, item: GameItemMutation) -> GameMutationResult:
        self.add_calls.append((player_id, item))
        return await self._mutate(player_id, item, operation="ADD")

    async def remove_item(self, player_id: int, item: GameItemMutation) -> GameMutationResult:
        self.remove_calls.append((player_id, item))
        return await self._mutate(player_id, item, operation="REMOVE")

    async def replace_inventory(
        self,
        player_id: int,
        entries: list[GameInventoryEntry],
        metadata: dict[str, Any] | None = None,
    ) -> GameMutationResult:
        if player_id not in self._online:
            return GameMutationResult(
                success=False,
                error_code="PLAYER_OFFLINE",
                error_message="Personagem offline",
            )
        if self._fail_next:
            code = self._fail_next
            self._fail_next = None
            return GameMutationResult(success=False, error_code=code, error_message="Simulated pre-write failure")

        _ = self._resolve_actor(player_id)
        new_entries = _entries_to_dicts(entries)
        self._inventories[player_id] = new_entries
        per_player_mode = self._fail_mode_for.pop(int(player_id), None)
        if per_player_mode == "timeout_after_write":
            return GameMutationResult(
                success=False,
                previous_quantity=None,
                current_quantity=None,
                error_code="TIMEOUT",
                error_message="Timeout após possível escrita",
                entries=_dicts_to_entries(new_entries),
            )
        if self._fail_mode == "timeout_after_write":
            self._fail_mode = None
            return GameMutationResult(
                success=False,
                previous_quantity=None,
                current_quantity=None,
                error_code="TIMEOUT",
                error_message="Timeout após possível escrita",
                entries=_dicts_to_entries(new_entries),
            )
        if self._fail_mode == "lost_response":
            self._fail_mode = None
            return GameMutationResult(
                success=False,
                error_code="TIMEOUT",
                error_message="Resposta perdida após escrita",
                entries=_dicts_to_entries(new_entries),
            )
        if self._fail_mode == "divergent_confirm":
            self._fail_mode = None
            return GameMutationResult(
                success=False,
                error_code="CONFIRMATION_FAILED",
                error_message="Confirmação divergente",
                entries=_dicts_to_entries(new_entries),
            )
        return GameMutationResult(
            success=True,
            entries=_dicts_to_entries(new_entries),
        )

    async def _mutate(
        self,
        player_id: int,
        item: GameItemMutation,
        *,
        operation: str,
    ) -> GameMutationResult:
        if player_id not in self._online:
            return GameMutationResult(
                success=False,
                error_code="PLAYER_OFFLINE",
                error_message="Personagem offline",
            )
        if self._fail_next:
            code = self._fail_next
            self._fail_next = None
            return GameMutationResult(success=False, error_code=code, error_message="Simulated pre-write failure")

        # 1) resolve actor fresco 2) get 3) mutate copy 4) set 5) get confirm
        _ = self._resolve_actor(player_id)
        before_entries = copy_entries(self._inventories.get(player_id, []))
        ref = normalize_item_reference(
            base_id=item.base_id,
            plugin_name=item.plugin_name,
            editor_id=item.editor_id,
        )
        allow_equipped = bool((item.metadata or {}).get("allowRemoveEquipped"))
        try:
            if operation == "ADD":
                new_entries, before_q, after_q = add_item_to_entries(before_entries, ref, item.quantity)
            else:
                new_entries, before_q, after_q = remove_item_from_entries(
                    before_entries,
                    ref,
                    item.quantity,
                    allow_remove_equipped=allow_equipped,
                )
        except EntryMutationError as exc:
            return GameMutationResult(
                success=False,
                previous_quantity=total_quantity(before_entries, ref),
                current_quantity=total_quantity(before_entries, ref),
                error_code=exc.code,
                error_message=str(exc),
                entries=_dicts_to_entries(before_entries),
            )

        # Aplicar escrita
        self._inventories[player_id] = new_entries

        if self._fail_mode == "timeout_after_write":
            self._fail_mode = None
            return GameMutationResult(
                success=False,
                previous_quantity=before_q,
                current_quantity=None,
                error_code="TIMEOUT",
                error_message="Timeout após possível escrita",
                entries=_dicts_to_entries(new_entries),
            )
        if self._fail_mode == "lost_response":
            self._fail_mode = None
            return GameMutationResult(
                success=False,
                previous_quantity=before_q,
                current_quantity=None,
                error_code="TIMEOUT",
                error_message="Resposta perdida após escrita",
                entries=_dicts_to_entries(new_entries),
            )
        if self._fail_mode == "divergent_confirm":
            self._fail_mode = None
            # Inventário foi escrito, mas confirmação reporta valor errado
            return GameMutationResult(
                success=False,
                previous_quantity=before_q,
                current_quantity=before_q,  # divergente de propósito
                error_code="CONFIRMATION_FAILED",
                error_message="Confirmação divergente",
                entries=_dicts_to_entries(new_entries),
            )

        # Confirmação por re-leitura
        confirmed = copy_entries(self._inventories.get(player_id, []))
        confirmed_q = total_quantity(confirmed, ref)
        if confirmed_q != after_q:
            return GameMutationResult(
                success=False,
                previous_quantity=before_q,
                current_quantity=confirmed_q,
                error_code="CONFIRMATION_FAILED",
                error_message="Quantidade confirmada diverge do esperado",
                entries=_dicts_to_entries(confirmed),
            )
        return GameMutationResult(
            success=True,
            previous_quantity=before_q,
            current_quantity=confirmed_q,
            entries=_dicts_to_entries(confirmed),
        )

    async def update_item_instance(
        self,
        player_id: int,
        instance_id: str,
        changes: GameItemInstanceChanges,
    ) -> GameMutationResult:
        return GameMutationResult(
            success=False,
            error_code="UNSUPPORTED",
            error_message="update_item_instance não suportado",
        )
