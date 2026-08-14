"""Wipe global de inventário + starter aleatório para personagens online."""

from __future__ import annotations

import logging
import random
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any
from uuid import UUID

from sqlalchemy import delete, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.inventory.protocol import GameInventoryAdapter
from app.adapters.inventory.skymp import is_character_online
from app.domain.inventory.item_matching import normalize_item_reference
from app.domain.trade.enums import TradeSessionState
from app.models.inventory import (
    CharacterInventoryEntry,
    InventoryCommandRow,
    InventoryCommandStatusDb,
    InventoryReservationRow,
)
from app.models.trade import TradeActiveLockRow, TradeOfferItemRow, TradeSessionRow
from app.services.inventory.store import AuthoritativeInventoryStore
from app.services.inventory.sync import InventorySyncService
from app.services.item_catalog import reload_item_catalog
from app.services.item_catalog_merge import merge_catalog

logger = logging.getLogger(__name__)

GOLD_CANONICAL_ID = "Skyrim.esm:0000000F"
LOCKPICK_CANONICAL_ID = "Skyrim.esm:0000000A"


def _usable_pool(items: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    by_type: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in items:
        if not row.get("enabled", False):
            continue
        if row.get("quest_item"):
            continue
        if row.get("playable") is False:
            continue
        if not row.get("discovered", True):
            continue
        edid = str(row.get("editor_id") or "")
        # Evita templates/enchanted/test no starter
        if edid.startswith(("Ench", "dun", "DLC1", "DLC2", "MG", "MQ", "TG", "DB")):
            continue
        if "Test" in edid or "Dummy" in edid:
            continue
        value = int(row.get("value") or 0)
        rt = str(row.get("record_type") or "MISC")
        if rt in {"WEAP", "ARMO"} and value > 800:
            continue
        if rt == "WEAP" and value <= 0:
            continue
        by_type[rt].append(row)
    return by_type


def build_random_kit(rng: random.Random, catalog_items: list[dict[str, Any]]) -> list[tuple[str, int]]:
    """Retorna lista (canonical_id, quantity) para starter aleatório."""
    pool = _usable_pool(catalog_items)
    kit: list[tuple[str, int]] = []

    gold = rng.randint(200, 750)
    kit.append((GOLD_CANONICAL_ID, gold))

    # Lockpick se existir no catálogo efetivo
    if any(str(i.get("canonical_id")) == LOCKPICK_CANONICAL_ID for i in catalog_items):
        kit.append((LOCKPICK_CANONICAL_ID, rng.randint(8, 25)))

    def pick(rt: str, n: int) -> list[dict[str, Any]]:
        options = list(pool.get(rt) or [])
        if not options:
            return []
        rng.shuffle(options)
        return options[: min(n, len(options))]

    for weap in pick("WEAP", rng.randint(1, 2)):
        kit.append((str(weap["canonical_id"]), 1))
        edid = str(weap.get("editor_id") or "").lower()
        name = str(weap.get("name") or "").lower()
        if "bow" in edid or "bow" in name or "arco" in name:
            ammo = pick("AMMO", 1)
            if ammo:
                kit.append((str(ammo[0]["canonical_id"]), rng.randint(20, 60)))

    for armor in pick("ARMO", rng.randint(1, 3)):
        kit.append((str(armor["canonical_id"]), 1))

    for potion in pick("ALCH", rng.randint(2, 4)):
        qty = rng.randint(1, 3) if potion.get("stackable", True) else 1
        kit.append((str(potion["canonical_id"]), qty))

    for misc in pick("MISC", rng.randint(0, 2)):
        if str(misc.get("canonical_id")) in {GOLD_CANONICAL_ID, LOCKPICK_CANONICAL_ID}:
            continue
        qty = rng.randint(1, 5) if misc.get("stackable", True) else 1
        kit.append((str(misc["canonical_id"]), qty))

    # Dedup quantities
    merged: dict[str, int] = {}
    for cid, qty in kit:
        merged[cid] = merged.get(cid, 0) + int(qty)
    return list(merged.items())


async def list_online_character_ids(redis: Any, character_ids: list[UUID]) -> list[UUID]:
    online: list[UUID] = []
    for cid in character_ids:
        if await is_character_online(redis, cid):
            online.append(cid)
    return online


async def scan_online_character_ids(redis: Any) -> list[UUID]:
    """Lê chaves presence:character:* do Redis."""
    out: list[UUID] = []
    async for key in redis.scan_iter(match="presence:character:*", count=200):
        text = key.decode() if isinstance(key, (bytes, bytearray)) else str(key)
        suffix = text.rsplit(":", 1)[-1]
        try:
            out.append(UUID(suffix))
        except ValueError:
            continue
    return out


async def wipe_all_character_inventories(db: AsyncSession) -> dict[str, int]:
    """Apaga inventário autoritativo de todos + reservas + trades ativos + commands pendentes."""
    # Trades ativos
    active_states = [
        TradeSessionState.PENDING.value,
        TradeSessionState.NEGOTIATING.value,
        TradeSessionState.SETTLING.value,
    ]
    sessions = (
        await db.scalars(select(TradeSessionRow).where(TradeSessionRow.state.in_(active_states)))
    ).all()
    cancelled_trades = 0
    now = datetime.now(timezone.utc)
    for session in sessions:
        session.state = TradeSessionState.CANCELLED.value
        session.cancel_reason = "INVENTORY_WIPE"
        session.cancelled_at = now
        cancelled_trades += 1
        await db.execute(delete(TradeOfferItemRow).where(TradeOfferItemRow.session_id == session.id))

    await db.execute(delete(TradeActiveLockRow))

    res_del = await db.execute(delete(InventoryReservationRow))
    entry_del = await db.execute(delete(CharacterInventoryEntry))
    # Tabela legado (slots_json) — zera para não conflitar com sync antigo
    legacy = await db.execute(text("UPDATE character_inventory SET slots_json = '[]'::jsonb, version = version + 1"))

    cmd_upd = await db.execute(
        update(InventoryCommandRow)
        .where(
            InventoryCommandRow.status.in_(
                [
                    InventoryCommandStatusDb.PENDING,
                    InventoryCommandStatusDb.QUEUED,
                    InventoryCommandStatusDb.APPLYING,
                ]
            )
        )
        .values(
            status=InventoryCommandStatusDb.CANCELLED,
            last_error="inventory wipe",
            last_error_code="INVENTORY_WIPE",
            last_error_message="Inventário resetado por CLI",
        )
    )
    await db.commit()
    return {
        "entries_deleted": int(entry_del.rowcount or 0),
        "reservations_deleted": int(res_del.rowcount or 0),
        "trades_cancelled": cancelled_trades,
        "commands_cancelled": int(cmd_upd.rowcount or 0),
        "legacy_rows_cleared": int(legacy.rowcount or 0),
    }


async def assign_random_kits_to_online(
    db: AsyncSession,
    redis: Any,
    adapter: GameInventoryAdapter,
    *,
    seed: int | None = None,
    character_ids: list[UUID] | None = None,
) -> dict[str, Any]:
    reload_item_catalog()
    root = merge_catalog()
    catalog_items = list(root.get("items") or [])
    rng = random.Random(seed)

    online = character_ids if character_ids is not None else await scan_online_character_ids(redis)
    store = AuthoritativeInventoryStore(db)
    sync = InventorySyncService(db, redis, adapter)

    results: list[dict[str, Any]] = []
    for cid in online:
        kit = build_random_kit(rng, catalog_items)
        for canonical_id, qty in kit:
            ref = normalize_item_reference(canonical_id=canonical_id)
            await store.add(cid, ref, qty)
        await db.commit()
        sync_result = await sync.sync_character_inventory(
            cid,
            metadata={"source": "cli.reset-inventories", "reason": "random_starter"},
            mark_reconciliation_on_failure=True,
        )
        results.append(
            {
                "characterId": str(cid),
                "kit": [{"itemId": i, "quantity": q} for i, q in kit],
                "sync": sync_result.as_dict(),
            }
        )
        logger.info(
            "random_kit_assigned character_id=%s items=%s sync_ok=%s",
            cid,
            len(kit),
            sync_result.success,
        )
    return {"online": len(online), "assignments": results, "catalog_sha256": root.get("catalog_sha256")}


async def reset_inventories_with_random_online(
    db: AsyncSession,
    redis: Any,
    adapter: GameInventoryAdapter,
    *,
    seed: int | None = None,
) -> dict[str, Any]:
    online_before = await scan_online_character_ids(redis)
    wipe_stats = await wipe_all_character_inventories(db)

    # Projeta inventário vazio nos online (limpa SkyMP)
    sync = InventorySyncService(db, redis, adapter)
    empty_syncs: list[dict[str, Any]] = []
    for cid in online_before:
        result = await sync.sync_character_inventory(
            cid,
            metadata={"source": "cli.reset-inventories", "reason": "wipe"},
            mark_reconciliation_on_failure=False,
        )
        empty_syncs.append({"characterId": str(cid), "sync": result.as_dict()})

    grant_stats = await assign_random_kits_to_online(
        db, redis, adapter, seed=seed, character_ids=online_before
    )
    return {
        "wipe": wipe_stats,
        "emptySyncs": empty_syncs,
        "grants": grant_stats,
    }
