"""Debug Orpeus inventory auth vs runtime."""
from __future__ import annotations

import asyncio
from uuid import UUID

from sqlalchemy import desc, select

from app.adapters.inventory.skymp import SkyMpInventoryAdapter, is_character_online
from app.database.redis import get_redis
from app.database.session import SessionLocal
from app.models import Character, EngineProfile
from app.models.inventory import InventoryReconciliationRow, InventoryTransactionRow
from app.services.inventory.store import AuthoritativeInventoryStore
from app.services.inventory.sync import InventorySyncService

CID = UUID("019fd254-214e-79a1-935a-a2917ef26e0b")


async def main() -> None:
    redis = await get_redis()
    async with SessionLocal() as db:
        character = await db.get(Character, CID)
        profile = await db.scalar(select(EngineProfile).where(EngineProfile.character_id == CID))
        online = await is_character_online(redis, CID)
        presence = await redis.get(f"presence:character:{CID}")
        print("character", character.name if character else None, CID)
        print("profileId", int(profile.profile_id) if profile else None)
        print("online_redis", online)
        print("presence", presence.decode() if isinstance(presence, bytes) else presence)

        store = AuthoritativeInventoryStore(db)
        entries = await store.list_entries(CID)
        print("AUTH", len(entries))
        for e in entries:
            print(f"  baseId={e.base_id} qty={e.quantity} canon={e.canonical_item_id}")

        txs = (
            await db.execute(
                select(InventoryTransactionRow)
                .where(InventoryTransactionRow.character_id == CID)
                .order_by(desc(InventoryTransactionRow.created_at))
                .limit(20)
            )
        ).scalars().all()
        print("TX")
        for t in txs:
            print(
                f"  {t.created_at} type={t.transaction_type} status={t.status} "
                f"reason={t.reason!r} err={t.error_code} msg={t.error_message!r}"
            )

        recons = (
            await db.execute(
                select(InventoryReconciliationRow)
                .where(InventoryReconciliationRow.character_id == CID)
                .order_by(desc(InventoryReconciliationRow.created_at))
                .limit(10)
            )
        ).scalars().all()
        print("RECON")
        for r in recons:
            print(
                f"  {r.created_at} status={r.status} by={r.triggered_by_id} meta={r.metadata_json}"
            )

        adapter = SkyMpInventoryAdapter(redis)
        pid = int(profile.profile_id)
        print("QUERY runtime...")
        try:
            snap = await adapter.get_inventory(pid)
            print("RUNTIME online=", snap.online, "count=", len(snap.entries or []))
            for e in snap.entries or []:
                print(
                    f"  baseId={e.base_id} count={e.count} worn={e.worn} "
                    f"wornLeft={e.worn_left} name={e.name}"
                )
        except Exception as ex:
            print("RUNTIME FAIL", type(ex).__name__, ex)

        print("FORCE SYNC again...")
        sync = InventorySyncService(db, redis, adapter)
        result = await sync.sync_character_inventory(
            CID,
            metadata={"source": "debug-orpeus-resync"},
            mark_reconciliation_on_failure=True,
        )
        print("SYNC", result.as_dict())

        print("REQUERY runtime...")
        try:
            snap2 = await adapter.get_inventory(pid)
            print("RUNTIME2 online=", snap2.online, "count=", len(snap2.entries or []))
            for e in snap2.entries or []:
                print(f"  baseId={e.base_id} count={e.count} worn={e.worn} name={e.name}")
        except Exception as ex:
            print("RUNTIME2 FAIL", type(ex).__name__, ex)

        await db.commit()


if __name__ == "__main__":
    asyncio.run(main())
