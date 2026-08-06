"""Capacidades suportadas pelo adapter de inventário do jogo."""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True, slots=True)
class InventoryCapabilities:
    """Declara o que o adapter consegue fazer com as APIs reais do SkyMP."""

    can_list_inventory: bool = False
    can_get_item_count: bool = False
    can_add_item: bool = False
    can_remove_item: bool = False
    can_update_item_instance: bool = False
    can_detect_equipped: bool = False
    can_detect_item_events: bool = False
    can_query_offline: bool = False
    notes: tuple[str, ...] = field(default_factory=tuple)

    def as_dict(self) -> dict[str, bool | list[str]]:
        return {
            "canListInventory": self.can_list_inventory,
            "canGetItemCount": self.can_get_item_count,
            "canAddItem": self.can_add_item,
            "canRemoveItem": self.can_remove_item,
            "canUpdateItemInstance": self.can_update_item_instance,
            "canDetectEquipped": self.can_detect_equipped,
            "canDetectItemEvents": self.can_detect_item_events,
            "canQueryOffline": self.can_query_offline,
            "notes": list(self.notes),
        }
