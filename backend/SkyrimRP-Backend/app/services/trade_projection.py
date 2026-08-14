"""Projeção pós-settlement de trade sem bloquear o HTTP confirm do gamemode."""

from __future__ import annotations

import asyncio
import logging
from typing import Any
from uuid import UUID

logger = logging.getLogger(__name__)

_background_tasks: set[asyncio.Task[Any]] = set()


def schedule_trade_settlement_sync(snap: dict[str, Any]) -> None:
    """Dispara sync A/B em background. Não cancela se a request HTTP terminar."""
    pending = list(snap.get("pendingSyncCharacterIds") or [])
    if not pending:
        return
    payload = {
        "sessionId": str(snap.get("sessionId") or ""),
        "settlementId": str(snap.get("settlementId") or ""),
        "inventoryTransactionId": str(snap.get("inventoryTransactionId") or ""),
        "pendingSyncCharacterIds": [str(c) for c in pending],
    }
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        logger.warning("trade_settlement_sync_skip no_running_loop session=%s", payload["sessionId"])
        return
    task = loop.create_task(_run_trade_settlement_sync(payload), name=f"trade-sync:{payload['sessionId']}")
    _background_tasks.add(task)
    task.add_done_callback(_background_tasks.discard)


async def _sync_one_character(
    character_id: UUID,
    *,
    redis: Any,
    adapter: Any,
    metadata: dict[str, Any],
    mark_reconciliation_on_failure: bool,
) -> dict[str, Any]:
    """Uma sessão DB por personagem — seguro para paralelismo futuro."""
    from app.database.session import SessionLocal
    from app.services.inventory.sync import InventorySyncService

    async with SessionLocal() as db:
        sync = InventorySyncService(db, redis, adapter)
        result = await sync.sync_character_inventory(
            character_id,
            metadata={**metadata, "characterId": str(character_id)},
            mark_reconciliation_on_failure=mark_reconciliation_on_failure,
        )
        await db.commit()
        return result.as_dict()


async def _run_trade_settlement_sync(payload: dict[str, Any]) -> None:
    from app.adapters.inventory.skymp import SkyMpInventoryAdapter
    from app.database.redis import get_redis

    pending = [UUID(str(c)) for c in (payload.get("pendingSyncCharacterIds") or [])]
    session_id = payload.get("sessionId")
    logger.info(
        "trade_settlement_sync_async_started session=%s characters=%s",
        session_id,
        [str(c) for c in pending],
    )
    try:
        redis = await get_redis()
        adapter = SkyMpInventoryAdapter(redis)
        base_meta = {
            "source": "trade-settlement",
            "tradeSessionId": str(session_id or ""),
            "settlementId": str(payload.get("settlementId") or ""),
            "transactionId": str(payload.get("inventoryTransactionId") or ""),
            "correlationId": str(session_id or ""),
        }
        for attempt in (1, 2):
            results: dict[str, dict[str, Any]] = {}
            # Sequencial + sessão isolada por personagem (evita IllegalStateChangeError).
            for cid in pending:
                results[str(cid)] = await _sync_one_character(
                    cid,
                    redis=redis,
                    adapter=adapter,
                    metadata={**base_meta, "attempt": attempt},
                    mark_reconciliation_on_failure=(attempt == 2),
                )
            failed = [
                cid
                for cid, row in results.items()
                if not row.get("success") and not row.get("offline")
            ]
            logger.info(
                "trade_settlement_sync_async_attempt session=%s attempt=%s results=%s",
                session_id,
                attempt,
                {
                    cid: {
                        "success": row.get("success"),
                        "offline": row.get("offline"),
                        "code": row.get("errorCode"),
                        "authCount": row.get("authoritativeItemCount"),
                        "runtimeAfter": row.get("runtimeItemCountAfter"),
                    }
                    for cid, row in results.items()
                },
            )
            if not failed:
                break
            await asyncio.sleep(0.6)
    except Exception:  # noqa: BLE001
        logger.exception("trade_settlement_sync_async_failed session=%s", session_id)
