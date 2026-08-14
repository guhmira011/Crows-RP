"""Audit how Ra Khir obtained a Daedric sword."""
from __future__ import annotations

import asyncio
import json
from uuid import UUID

from sqlalchemy import select, text

from app.adapters.inventory.skymp import SkyMpInventoryAdapter, is_character_online
from app.database.redis import get_redis
from app.database.session import SessionLocal
from app.models import Character, EngineProfile
from app.models.inventory import (
    CharacterInventoryEntry,
    ContainerLootEntry,
    InventoryAuditLogRow,
    InventoryCommandRow,
    InventoryReconciliationRow,
    InventorySnapshotRow,
    InventoryTransactionItemRow,
    InventoryTransactionRow,
)
from app.models.rbac import AdminAction
from app.services.inventory.store import AuthoritativeInventoryStore

CID = UUID("019fd455-e267-7b63-b938-cfd7094e4b5a")
DAEDRIC_CANONICAL = "Skyrim.esm:000139B9"
DAEDRIC_BASE = 80313  # 0x139B9


def dump(obj) -> str:
    return json.dumps(obj, default=str, ensure_ascii=False, indent=2)


async def main() -> None:
    redis = await get_redis()
    async with SessionLocal() as db:
        character = await db.get(Character, CID)
        print("=== CHARACTER ===")
        print(f"name={character.name if character else '?'} id={CID}")

        print("\n=== AUTHORITATIVE ENTRIES (daedric / high-value weapons) ===")
        entries = (
            await db.execute(
                select(CharacterInventoryEntry)
                .where(CharacterInventoryEntry.character_id == CID)
                .order_by(CharacterInventoryEntry.updated_at.desc())
            )
        ).scalars().all()
        print(f"total_entries={len(entries)}")
        for e in entries:
            ed = (e.editor_id or "") + (e.canonical_item_id or "")
            hot = (
                "daedric" in ed.lower()
                or e.base_id == DAEDRIC_BASE
                or e.canonical_item_id == DAEDRIC_CANONICAL
                or "139B9" in (e.canonical_item_id or "").upper()
            )
            line = (
                f"{'*' if hot else ' '} {e.canonical_item_id} base={e.base_id} "
                f"edid={e.editor_id} qty={e.quantity} reserved={e.reserved_quantity} "
                f"created={e.created_at} updated={e.updated_at}"
            )
            if hot or e.quantity > 0:
                print(line)

        print("\n=== TX ITEMS matching daedric / 80313 / 139B9 / editor Daedric ===")
        q = text(
            """
            SELECT t.id, t.transaction_type, t.status, t.created_by_type, t.created_by_id,
                   t.source_type, t.source_id, t.destination_type, t.destination_id,
                   t.idempotency_key, t.reason, t.metadata_json, t.created_at, t.applied_at,
                   t.source_character_id, t.target_character_id, t.error_code,
                   i.base_id, i.plugin_name, i.editor_id, i.quantity, i.operation, i.metadata_json AS item_meta
            FROM inventory_transaction_items i
            JOIN inventory_transactions t ON t.id = i.transaction_id
            WHERE (t.source_character_id = :cid OR t.target_character_id = :cid)
              AND (
                i.base_id = :base
                OR i.editor_id ILIKE '%daedric%'
                OR COALESCE(i.metadata_json::text, '') ILIKE '%139B9%'
                OR COALESCE(i.metadata_json::text, '') ILIKE '%daedric%'
                OR COALESCE(t.metadata_json::text, '') ILIKE '%139B9%'
                OR COALESCE(t.reason, '') ILIKE '%daedric%'
              )
            ORDER BY t.created_at DESC
            """
        )
        rows = (await db.execute(q, {"cid": CID, "base": DAEDRIC_BASE})).mappings().all()
        print(f"matches={len(rows)}")
        for r in rows:
            print(dump(dict(r)))

        print("\n=== ALL TRANSACTIONS for character (last 40) ===")
        txs = (
            await db.execute(
                select(InventoryTransactionRow)
                .where(
                    (InventoryTransactionRow.source_character_id == CID)
                    | (InventoryTransactionRow.target_character_id == CID)
                )
                .order_by(InventoryTransactionRow.created_at.desc())
                .limit(40)
            )
        ).scalars().all()
        for t in txs:
            items = (
                await db.execute(
                    select(InventoryTransactionItemRow).where(
                        InventoryTransactionItemRow.transaction_id == t.id
                    )
                )
            ).scalars().all()
            item_s = ", ".join(
                f"{i.operation} {i.editor_id or i.base_id}x{i.quantity}" for i in items
            )
            print(
                f"{t.created_at} {t.transaction_type} {t.status} by={t.created_by_type}:{t.created_by_id} "
                f"src={t.source_type}:{t.source_id} dst={t.destination_type}:{t.destination_id} "
                f"reason={t.reason} items=[{item_s}] idem={t.idempotency_key}"
            )

        print("\n=== AUDIT LOGS daedric/80313 ===")
        audits = (
            await db.execute(
                select(InventoryAuditLogRow)
                .where(InventoryAuditLogRow.character_id == CID)
                .order_by(InventoryAuditLogRow.created_at.desc())
                .limit(80)
            )
        ).scalars().all()
        daedric_audits = [
            a
            for a in audits
            if a.base_id == DAEDRIC_BASE
            or "daedric" in (a.reason or "").lower()
            or "139B9" in json.dumps(a.metadata_json or {}, default=str).upper()
            or "daedric" in json.dumps(a.metadata_json or {}, default=str).lower()
        ]
        print(f"recent_audits={len(audits)} daedric_hits={len(daedric_audits)}")
        for a in daedric_audits or audits[:15]:
            print(
                f"{a.created_at} action={a.action} op={a.operation} base={a.base_id} "
                f"prev={a.previous_quantity}->{a.current_quantity} status={a.status} "
                f"reason={a.reason} by={a.created_by_type}:{a.created_by_id} meta={a.metadata_json}"
            )

        print("\n=== CONTAINER LOOT with daedric ===")
        loot = (
            await db.execute(
                select(ContainerLootEntry).where(
                    (ContainerLootEntry.canonical_item_id == DAEDRIC_CANONICAL)
                    | (ContainerLootEntry.base_id == DAEDRIC_BASE)
                )
            )
        ).scalars().all()
        print(f"loot_rows={len(loot)}")
        for e in loot:
            print(
                f"dungeon={e.dungeon_id} gen={e.generation} container={e.container_id} "
                f"item={e.canonical_item_id} qty={e.quantity} remaining={e.remaining_quantity} "
                f"created={e.created_at} meta={e.metadata_json}"
            )

        print("\n=== RECONCILIATIONS ===")
        recs = (
            await db.execute(
                select(InventoryReconciliationRow)
                .where(InventoryReconciliationRow.character_id == CID)
                .order_by(InventoryReconciliationRow.created_at.desc())
                .limit(20)
            )
        ).scalars().all()
        print(f"recs={len(recs)}")
        for r in recs:
            meta = json.dumps(r.metadata_json or {}, default=str)
            hot = "139B9" in meta.upper() or "daedric" in meta.lower() or "80313" in meta
            print(
                f"{'*' if hot else ' '} {r.created_at} status={r.status} sev={r.severity} "
                f"res={r.resolution} reason={r.resolution_reason} meta={r.metadata_json}"
            )

        print("\n=== COMMANDS ===")
        cmds = (
            await db.execute(
                select(InventoryCommandRow)
                .where(InventoryCommandRow.character_id == CID)
                .order_by(InventoryCommandRow.created_at.desc())
                .limit(20)
            )
        ).scalars().all()
        for c in cmds:
            print(
                f"{c.created_at} {c.status} type={c.command_type if hasattr(c,'command_type') else ''} "
                f"payload={c.payload_json}"
            )

        print("\n=== ADMIN AUDIT (inventory.*) ===")
        try:
            admin_rows = (
                await db.execute(
                    select(AdminAction)
                    .where(AdminAction.target_character_id == CID)
                    .order_by(AdminAction.created_at.desc())
                    .limit(30)
                )
            ).scalars().all()
            print(f"admin_rows={len(admin_rows)}")
            for a in admin_rows:
                print(
                    f"{a.created_at} {a.action_type} result={a.result} reason={a.reason} meta={a.metadata_json}"
                )
        except Exception as exc:
            print(f"admin audit query failed: {exc}")

        print("\n=== SNAPSHOTS (look for 139B9 / 80313) ===")
        snaps = (
            await db.execute(
                select(InventorySnapshotRow)
                .where(InventorySnapshotRow.character_id == CID)
                .order_by(InventorySnapshotRow.captured_at.desc())
                .limit(8)
            )
        ).scalars().all()
        print(f"snaps={len(snaps)}")
        for s in snaps:
            items = s.items_json if isinstance(s.items_json, list) else []
            hits = []
            for it in items:
                if not isinstance(it, dict):
                    continue
                bid = it.get("baseId") or it.get("base_id")
                cid = str(it.get("canonicalId") or it.get("canonical_id") or "")
                ed = str(it.get("editorId") or it.get("editor_id") or "")
                if bid == DAEDRIC_BASE or "139B9" in cid.upper() or "daedric" in ed.lower():
                    hits.append(it)
            print(
                f"{s.captured_at} src={s.source} rev={s.revision} items={len(items)} daedric_hits={len(hits)}"
            )
            for h in hits:
                print("   ", h)

        print("\n=== RECONCILIATION ITEMS daedric ===")
        rec_items = (
            await db.execute(
                text(
                    """
                    SELECT r.id, r.created_at, r.status, r.severity, r.resolution,
                           i.base_id, i.editor_id, i.divergence_type,
                           i.snapshot_quantity, i.live_quantity, i.expected_quantity, i.metadata_json
                    FROM inventory_reconciliation_items i
                    JOIN inventory_reconciliations r ON r.id = i.reconciliation_id
                    WHERE r.character_id = :cid
                      AND (i.base_id = :base OR i.editor_id ILIKE '%daedric%')
                    ORDER BY r.created_at DESC
                    """
                ),
                {"cid": CID, "base": DAEDRIC_BASE},
            )
        ).mappings().all()
        print(f"rec_item_hits={len(rec_items)}")
        for r in rec_items:
            print(dump(dict(r)))

        print("\n=== RUNTIME ===")
        online = await is_character_online(redis, CID)
        profile = await db.scalar(select(EngineProfile).where(EngineProfile.character_id == CID))
        print(f"online={online} profile={profile.profile_id if profile else None}")
        if profile:
            adapter = SkyMpInventoryAdapter(redis)
            try:
                live = await adapter.get_inventory(int(profile.profile_id))
                print(f"live_online={live.online} actor={live.actor_id} entries={len(live.entries)}")
                for it in live.entries:
                    name = (it.name or "")
                    if it.base_id == DAEDRIC_BASE or "daedr" in name.lower() or it.base_id in {80313, 0x139B9}:
                        print(
                            f" LIVE HIT base={it.base_id} count={it.count} worn={it.worn} "
                            f"name={it.name} ench={it.enchantment_id} extra={it.extra}"
                        )
                # also print all weapons
                print(" -- all live entries with count>0 --")
                for it in live.entries:
                    if it.count:
                        print(f"  base={it.base_id} count={it.count} worn={it.worn} name={it.name} ench={it.enchantment_id}")
            except Exception as exc:
                print(f"runtime read failed: {exc}")

        print("\n=== STORE SNAPSHOT SUMMARY ===")
        store = AuthoritativeInventoryStore(db)
        try:
            snap = await store.get_snapshot(CID)
            print(type(snap), getattr(snap, "revision", None))
        except Exception as exc:
            print(f"store failed: {exc}")


if __name__ == "__main__":
    asyncio.run(main())
