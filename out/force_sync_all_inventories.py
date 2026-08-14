"""Force authoritative → runtime inventory sync for all characters."""
from __future__ import annotations

import asyncio

from sqlalchemy import select

from app.adapters.inventory.skymp import SkyMpInventoryAdapter, is_character_online
from app.database.redis import get_redis
from app.database.session import SessionLocal
from app.models import Character, EngineProfile
from app.services.inventory.store import AuthoritativeInventoryStore
from app.services.inventory.sync import InventorySyncService

KIT_BASES = {221598, 221596, 80161, 80160, 77591, 77590}


async def main() -> None:
    redis = await get_redis()
    keys = await redis.keys("presence:character:*")
    print(f"presence_keys={len(keys)}")
    for k in keys:
        kk = k.decode() if isinstance(k, bytes) else str(k)
        v = await redis.get(k)
        vv = v.decode() if isinstance(v, bytes) else str(v)
        print(f"  {kk}={vv}")

    async with SessionLocal() as db:
        rows = (
            await db.execute(
                select(Character, EngineProfile)
                .outerjoin(EngineProfile, EngineProfile.character_id == Character.id)
                .order_by(Character.name)
            )
        ).all()
        sync = InventorySyncService(db, redis, SkyMpInventoryAdapter(redis))
        store = AuthoritativeInventoryStore(db)

        for character, profile in rows:
            online = await is_character_online(redis, character.id)
            entries = await store.list_entries(character.id)
            kit = sorted(
                {
                    int(e.base_id)
                    for e in entries
                    if int(e.base_id) in KIT_BASES and int(e.quantity) > 0
                }
            )
            pid = int(profile.profile_id) if profile else None
            print(
                f"-- {character.name} online={online} profile={pid} "
                f"auth_items={len(entries)} kit={kit}"
            )
            result = await sync.sync_character_inventory(
                character.id,
                metadata={"source": "admin-force-sync-kit"},
                mark_reconciliation_on_failure=True,
            )
            print(f"   SYNC {result.as_dict()}")
        await db.commit()
    print("done")


if __name__ == "__main__":
    asyncio.run(main())
