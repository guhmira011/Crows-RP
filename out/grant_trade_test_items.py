"""Grant trade-test items to currently online characters. Run inside backend container."""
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
from app.services.inventory.lock import InventoryDistributedLock
from app.services.inventory.transactions import InventoryOperationActor, InventoryTransactionService

ONLINE = [
    UUID("019fd254-214e-79a1-935a-a2917ef26e0b"),  # Orpeus
    UUID("019fd455-e267-7b63-b938-cfd7094e4b5a"),  # Ra Khir
]

KITS: dict[str, list[tuple[int, int, str]]] = {
    "019fd254-214e-79a1-935a-a2917ef26e0b": [
        (15, 800, "Gold"),
        (77591, 1, "Iron Sword"),
        (256734, 8, "Potion of Healing"),
        (80253, 40, "Iron Arrow"),
        (417949, 3, "Bread"),
    ],
    "019fd455-e267-7b63-b938-cfd7094e4b5a": [
        (15, 1200, "Gold"),
        (80265, 1, "Steel Sword"),
        (256733, 5, "Potion of Minor Healing"),
        (10, 12, "Lockpick"),
        (412465, 2, "Cheese Wheel"),
    ],
}


async def main() -> None:
    redis = await get_redis()
    stamp = int(time.time())
    actor = InventoryOperationActor(created_by_type=CreatedByType.ADMIN, created_by_id="trade-ui-test")
    async with SessionLocal() as db:
        tx = InventoryTransactionService(
            db,
            redis,
            SkyMpInventoryAdapter(redis),
            catalog=ItemCatalogService(db),
            audit=InventoryAuditService(db),
            lock=InventoryDistributedLock(redis),
        )
        for cid in ONLINE:
            character = await db.get(Character, cid)
            name = character.name if character else str(cid)
            print(f"== {name} {cid}")
            for base_id, qty, label in KITS[str(cid)]:
                result = await tx.grant_item(
                    character_id=cid,
                    item={"baseId": base_id},
                    quantity=qty,
                    actor=actor,
                    reason="Itens de teste para UI de trade",
                    idempotency_key=f"trade-ui-test:{cid}:{base_id}:{stamp}",
                )
                print(f"  {label} x{qty} -> {result.status} online={result.character_online}")
        await db.commit()
    print("done")


if __name__ == "__main__":
    asyncio.run(main())
