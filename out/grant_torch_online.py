"""Grant 1 vanilla torch (Torch01) to every currently online character."""
from __future__ import annotations

import asyncio
import time
from uuid import UUID

from app.adapters.inventory.skymp import SkyMpInventoryAdapter
from app.database.redis import get_redis
from app.database.session import SessionLocal
from app.domain.inventory.enums import CreatedByType
from app.models import Character
from app.services.inventory.audit import InventoryAuditService
from app.services.inventory.catalog import ItemCatalogService
from app.services.inventory.inventory_reset import scan_online_character_ids
from app.services.inventory.lock import InventoryDistributedLock
from app.services.inventory.transactions import InventoryOperationActor, InventoryTransactionService

TORCH_CANONICAL_ID = "Skyrim.esm:0001D4EC"
TORCH_QTY = 1


async def main() -> None:
    redis = await get_redis()
    stamp = int(time.time())
    actor = InventoryOperationActor(
        created_by_type=CreatedByType.ADMIN,
        created_by_id="grant-torch-online",
        can_grant_admin_only=True,
    )
    online = await scan_online_character_ids(redis)
    print(f"online={len(online)}")
    if not online:
        print("nobody online")
        return

    async with SessionLocal() as db:
        tx = InventoryTransactionService(
            db,
            redis,
            SkyMpInventoryAdapter(redis),
            catalog=ItemCatalogService(db),
            audit=InventoryAuditService(db),
            lock=InventoryDistributedLock(redis),
        )
        for cid in online:
            character = await db.get(Character, cid)
            name = character.name if character else str(cid)
            result = await tx.grant_item(
                character_id=cid,
                item={"canonicalId": TORCH_CANONICAL_ID},
                quantity=TORCH_QTY,
                actor=actor,
                reason="Entrega administrativa: tocha para jogadores online",
                idempotency_key=f"grant-torch-online:{cid}:{stamp}",
            )
            print(
                f"{name}\t{cid}\tstatus={result.status}\t"
                f"online={result.character_online}\t"
                f"qty={result.current_quantity}\t"
                f"err={result.error_code or ''}"
            )
        await db.commit()
    print("done")


if __name__ == "__main__":
    asyncio.run(main())
