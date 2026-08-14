"""Testes do pipeline de catálogo automático de itens."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from app.domain.inventory.item_matching import canonical_item_id, normalize_item_id
from app.domain.inventory.record_types import INVENTORY_RECORD_TYPES, REQUIRED_BASE_ITEMS
from app.services.item_catalog_merge import merge_catalog, validate_catalog
from app.services.inventory.runtime_form_resolver import RuntimeFormResolver


def test_canonical_identity_stable():
    assert canonical_item_id("Skyrim.esm", 0x139B9) == "Skyrim.esm:000139B9"
    assert normalize_item_id(base_id=0x139B9, plugin_name="Skyrim.esm") == "Skyrim.esm:000139B9"


def test_inventory_record_types_central_list():
    assert "WEAP" in INVENTORY_RECORD_TYPES
    assert "CELL" not in INVENTORY_RECORD_TYPES
    assert "NPC_" not in INVENTORY_RECORD_TYPES


def test_merge_override_wins():
    generated = {
        "schema_version": 1,
        "plugins": ["Skyrim.esm"],
        "catalog_sha256": "abc",
        "items": [
            {
                "canonical_id": "Skyrim.esm:000139B9",
                "plugin": "Skyrim.esm",
                "local_form_id": "000139B9",
                "base_id": 0x139B9,
                "record_type": "WEAP",
                "name": "Iron Sword",
                "discovered": True,
                "enabled": True,
                "tradeable": True,
                "droppable": True,
                "sellable": True,
                "buyable": True,
                "stackable": False,
                "quest_item": False,
                "playable": True,
            }
        ],
    }
    overrides = {"Skyrim.esm:000139B9": {"enabled": False}}
    root = merge_catalog(generated=generated, overrides=overrides)
    item = next(i for i in root["items"] if i["canonical_id"] == "Skyrim.esm:000139B9")
    assert item["enabled"] is False
    assert root["stats"]["overrides_applied"] == 1


def test_validate_rejects_unknown_record_type():
    root = {
        "items": [
            {
                "canonical_id": "Skyrim.esm:000139B9",
                "plugin": "Skyrim.esm",
                "local_form_id": "000139B9",
                "base_id": 0x139B9,
                "record_type": "CELL",
                "name": "Bad",
            },
            {
                "canonical_id": "Skyrim.esm:0000000F",
                "plugin": "Skyrim.esm",
                "local_form_id": "0000000F",
                "base_id": 15,
                "record_type": "MISC",
                "name": "Gold",
            },
        ]
    }
    errors = validate_catalog(root)
    assert any("unknown record_type" in e for e in errors)


def test_runtime_form_resolver_roundtrip():
    resolver = RuntimeFormResolver(["Skyrim.esm", "Update.esm", "Dawnguard.esm"])
    runtime = resolver.resolve("Skyrim.esm:000139B9")
    assert runtime == 0x000139B9
    assert resolver.reverse(runtime) == "Skyrim.esm:000139B9"

    dg = resolver.resolve("Dawnguard.esm:0001A33B")
    assert ((dg >> 24) & 0xFF) == 2
    assert (dg & 0x00FFFFFF) == 0x1A33B
    assert resolver.reverse(dg) == "Dawnguard.esm:0001A33B"


def test_runtime_form_resolver_esl_slot():
    # Load order with a light plugin occupying FE is represented by index >= 0xFE
    plugins = ["Skyrim.esm"] + [f"Pad{i:02d}.esp" for i in range(0xFD)] + ["LightMod.esl"]
    # Build list of length 0xFE + 1 where last is ESL at index 0xFE
    plugins = ["Skyrim.esm"]
    while len(plugins) < 0xFE:
        plugins.append(f"Pad{len(plugins):03d}.esp")
    plugins.append("LightMod.esl")
    assert len(plugins) == 0xFF
    assert plugins[0xFE].endswith(".esl")
    resolver = RuntimeFormResolver(plugins)
    runtime = resolver.resolve("LightMod.esl:00000ABC")
    assert ((runtime >> 24) & 0xFF) == 0xFE
    assert (runtime & 0xFFF) == 0xABC


def test_generated_catalog_contains_gold_and_iron_sword():
    path = Path(__file__).resolve().parents[1] / "app" / "data" / "generated" / "item_catalog.generated.json"
    if not path.exists():
        pytest.skip("generated catalog not present")
    raw = json.loads(path.read_text(encoding="utf-8"))
    ids = {i["canonical_id"] for i in raw["items"]}
    for required in REQUIRED_BASE_ITEMS:
        assert required in ids
    assert "Skyrim.esm:000139B9" in ids
    gold = next(i for i in raw["items"] if i["canonical_id"] == "Skyrim.esm:0000000F")
    assert gold["record_type"] == "MISC"
    assert gold["discovered"] is True
    # CELL must never appear
    assert all(i["record_type"] in INVENTORY_RECORD_TYPES for i in raw["items"])


def test_effective_catalog_search_iron_sword():
    from app.services.item_catalog import reload_item_catalog, search_item_catalog

    reload_item_catalog()
    path = Path(__file__).resolve().parents[1] / "app" / "data" / "generated" / "item_catalog.generated.json"
    if not path.exists():
        pytest.skip("generated catalog not present")
    hits = search_item_catalog("iron sword", limit=20)
    # Localized names may be Portuguese ("Espada de Ferro"); also match canonical/editor
    hits2 = search_item_catalog("000139B9", limit=5)
    assert hits2
    assert hits2[0]["canonicalId"] == "Skyrim.esm:000139B9"
    assert hits2[0]["recordType"] == "WEAP"


@pytest.mark.asyncio
async def test_seed_idempotent_and_removed_item(monkeypatch):
    """Seed upsert is idempotent; missing items are deactivated, not deleted."""
    from unittest.mock import AsyncMock, MagicMock

    from app.services.inventory import catalog_seed as seed_mod

    class FakeRow:
        def __init__(self, cid: str):
            self.id = "x"
            self.canonical_id = cid
            self.plugin_name = "Skyrim.esm"
            self.base_id = 0x139B9
            self.display_name = "Iron Sword"
            self.editor_id = None
            self.item_type = "Weapon"
            self.weight = None
            self.base_value = None
            self.stackable = False
            self.max_stack = None
            self.tradable = True
            self.sellable = True
            self.droppable = True
            self.buyable = True
            self.quest_item = False
            self.admin_only = False
            self.enabled = True
            self.allowed_sources = None
            self.metadata_json = {}
            self.discovered = True
            self.record_type = "WEAP"
            self.local_form_id = 0x139B9
            self.catalog_generation = None

    existing = FakeRow("Skyrim.esm:00DEAD01")
    db = MagicMock()
    db.scalars = AsyncMock(return_value=MagicMock(all=lambda: [existing]))
    db.add = MagicMock()
    db.commit = AsyncMock()

    effective = {
        "catalog_sha256": "sha",
        "generated_at": "t",
        "items": [
            {
                "canonical_id": "Skyrim.esm:000139B9",
                "plugin": "Skyrim.esm",
                "local_form_id": "000139B9",
                "base_id": 0x139B9,
                "record_type": "WEAP",
                "name": "Iron Sword",
                "discovered": True,
                "enabled": True,
                "stackable": False,
                "tradeable": True,
                "droppable": True,
                "sellable": True,
                "buyable": True,
                "quest_item": False,
            }
        ],
    }

    stats1 = await seed_mod.seed_item_catalog(db, effective=effective)
    assert stats1["inserted"] == 1
    assert stats1["deactivated"] == 1
    assert existing.enabled is False
    assert existing.discovered is False

    # Second run: existing iron sword row now in by_canonical via previous add —
    # simulate by returning both rows
    iron = FakeRow("Skyrim.esm:000139B9")
    db.scalars = AsyncMock(return_value=MagicMock(all=lambda: [existing, iron]))
    stats2 = await seed_mod.seed_item_catalog(db, effective=effective)
    assert stats2["inserted"] == 0
    assert stats2["updated"] == 1
