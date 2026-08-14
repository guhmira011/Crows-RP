"""InventorySyncService — único caminho oficial authoritative → runtime (SkyMP).

Não é fonte da verdade. Lê o AuthoritativeInventoryStore e projeta via
InventoryRuntimeAdapter.replace_inventory (replace completo, não delta).
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.inventory.protocol import GameInventoryAdapter
from app.core.ids import new_uuid7
from app.models import EngineProfile
from app.models.inventory import InventoryReconciliationRow
from app.services.inventory import metrics as inv_metrics
from app.services.inventory.runtime import InventoryRuntimeAdapter
from app.services.inventory.store import AuthoritativeInventoryStore

logger = logging.getLogger(__name__)

_OFFLINE_CODES = frozenset({"PLAYER_OFFLINE", "ACTOR_OFFLINE", "UNSUPPORTED"})


@dataclass(slots=True)
class CharacterInventorySyncResult:
    character_id: UUID
    success: bool
    offline: bool = False
    requires_reconciliation: bool = False
    profile_id: int | None = None
    error_code: str | None = None
    error_message: str | None = None
    authoritative_item_count: int = 0
    runtime_item_count_before: int | None = None
    runtime_item_count_after: int | None = None
    metadata: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {
            "success": self.success,
            "offline": self.offline,
            "profileId": self.profile_id,
            "authoritativeItemCount": self.authoritative_item_count,
        }
        if self.requires_reconciliation:
            out["requiresReconciliation"] = True
        if self.error_code:
            out["errorCode"] = self.error_code
        if self.error_message:
            out["errorMessage"] = self.error_message
        if self.runtime_item_count_before is not None:
            out["runtimeItemCountBefore"] = self.runtime_item_count_before
        if self.runtime_item_count_after is not None:
            out["runtimeItemCountAfter"] = self.runtime_item_count_after
        return out


class InventorySyncService:
    """Canal único: PostgreSQL → AuthoritativeInventoryStore → RuntimeAdapter → SkyMP."""

    def __init__(
        self,
        db: AsyncSession,
        redis: Any,
        adapter: GameInventoryAdapter,
        *,
        store: AuthoritativeInventoryStore | None = None,
        runtime: InventoryRuntimeAdapter | None = None,
    ) -> None:
        self._db = db
        self._redis = redis
        self._store = store or AuthoritativeInventoryStore(db)
        self._runtime = runtime or InventoryRuntimeAdapter(adapter, redis)

    async def sync_character_inventory(
        self,
        character_id: UUID,
        *,
        metadata: dict[str, Any] | None = None,
        mark_reconciliation_on_failure: bool = True,
    ) -> CharacterInventorySyncResult:
        """Lê inventário autoritativo do DB e faz replace na projeção runtime.

        Não usa Redis presence como gate: tenta projetar via profileId → MpActor.
        Offline / falha de projeção NÃO reverte o DB — marca REQUIRES_RECONCILIATION.
        """
        meta = dict(metadata or {})
        meta.setdefault("characterId", str(character_id))
        source = str(meta.get("source") or "")
        logger.info(
            "inventory_sync_started character_id=%s trade_session_id=%s source=%s",
            character_id,
            meta.get("tradeSessionId"),
            source or None,
        )

        authoritative = await self._store.list_entries(character_id)
        auth_count = sum(1 for e in authoritative if int(e.quantity) > 0)
        profile = await self._db.scalar(select(EngineProfile).where(EngineProfile.character_id == character_id))
        if profile is None:
            logger.info("inventory_sync_skipped character_id=%s reason=NO_ENGINE_PROFILE", character_id)
            result = CharacterInventorySyncResult(
                character_id=character_id,
                success=True,
                offline=True,
                requires_reconciliation=True,
                authoritative_item_count=auth_count,
                error_code="NO_ENGINE_PROFILE",
            )
            if mark_reconciliation_on_failure:
                await self._mark_requires_reconciliation(character_id, result, meta)
            return result

        profile_id = int(profile.profile_id)
        runtime_before: int | None = None
        try:
            snap = await self._runtime.read_runtime_inventory(profile_id)
            if not snap.online:
                logger.info(
                    "inventory_sync_offline character_id=%s profile_id=%s",
                    character_id,
                    profile_id,
                )
                result = CharacterInventorySyncResult(
                    character_id=character_id,
                    success=True,
                    offline=True,
                    requires_reconciliation=True,
                    profile_id=profile_id,
                    authoritative_item_count=auth_count,
                    error_code="PLAYER_OFFLINE",
                )
                if mark_reconciliation_on_failure:
                    await self._mark_requires_reconciliation(character_id, result, meta)
                return result
            runtime_before = len([e for e in (snap.entries or []) if e.count > 0])
        except Exception as exc:  # noqa: BLE001
            logger.warning(
                "inventory_sync_runtime_read_failed character_id=%s profile_id=%s err=%s",
                character_id,
                profile_id,
                exc,
            )

        # forceDirty legado (empty→set) NÃO deve ser usado: zera o client no SkyMP.
        if "forceDirty" not in meta:
            meta["forceDirty"] = False
        else:
            # Ignora pedidos de dirty destrutivo; projeção é sempre set completo + nudge.
            meta["forceDirty"] = False

        proj = await self._runtime.apply_inventory_projection(
            profile_id,
            authoritative,
            metadata=meta,
        )
        runtime_after = len(proj.entries) if proj.entries else None
        if proj.success:
            # Refresh presence após sync bem-sucedido (evita TTL stale).
            await self._touch_presence(character_id, profile_id)
            logger.info(
                "inventory_sync_completed character_id=%s profile_id=%s "
                "authoritative_item_count=%s runtime_before=%s runtime_after=%s",
                character_id,
                profile_id,
                auth_count,
                runtime_before,
                runtime_after if runtime_after is not None else auth_count,
            )
            inv_metrics.inc("inventory_runtime_synced_total")
            return CharacterInventorySyncResult(
                character_id=character_id,
                success=True,
                offline=False,
                profile_id=profile_id,
                authoritative_item_count=auth_count,
                runtime_item_count_before=runtime_before,
                runtime_item_count_after=runtime_after if runtime_after is not None else auth_count,
            )

        offline = (proj.error_code or "") in _OFFLINE_CODES
        result = CharacterInventorySyncResult(
            character_id=character_id,
            success=False,
            offline=offline,
            requires_reconciliation=True,
            profile_id=profile_id,
            error_code=proj.error_code,
            error_message=proj.error_message,
            authoritative_item_count=auth_count,
            runtime_item_count_before=runtime_before,
            runtime_item_count_after=runtime_after,
        )
        logger.info(
            "inventory_sync_failed character_id=%s profile_id=%s code=%s",
            character_id,
            profile_id,
            proj.error_code,
        )
        if mark_reconciliation_on_failure:
            await self._mark_requires_reconciliation(character_id, result, meta)
        inv_metrics.inc("inventory_reconciliations_total")
        return result

    async def sync_many_characters(
        self,
        character_ids: list[UUID],
        *,
        metadata: dict[str, Any] | None = None,
        mark_reconciliation_on_failure: bool = True,
    ) -> dict[str, dict[str, Any]]:
        # Sequencial: AsyncSession SQLAlchemy NÃO permite operações concorrentes
        # (gather no mesmo db → IllegalStateChangeError / sync pela metade).
        out: dict[str, dict[str, Any]] = {}
        for cid in character_ids:
            per = dict(metadata or {})
            per["characterId"] = str(cid)
            result = await self.sync_character_inventory(
                cid,
                metadata=per,
                mark_reconciliation_on_failure=mark_reconciliation_on_failure,
            )
            out[str(cid)] = result.as_dict()
        return out

    async def _touch_presence(self, character_id: UUID, profile_id: int) -> None:
        if self._redis is None:
            return
        try:
            import json

            key = f"presence:character:{character_id}"
            payload: dict[str, Any] = {"profileId": profile_id}
            raw = await self._redis.get(key)
            if raw:
                try:
                    text = raw.decode() if isinstance(raw, bytes) else str(raw)
                    prev = json.loads(text)
                    if isinstance(prev, dict):
                        payload = {**prev, **payload}
                        if prev.get("actorId") is not None and payload.get("actorId") is None:
                            payload["actorId"] = prev["actorId"]
                except (TypeError, ValueError, json.JSONDecodeError):
                    pass
            await self._redis.set(key, json.dumps(payload), ex=600)
        except Exception as exc:  # noqa: BLE001
            logger.debug("presence_touch_failed character=%s err=%s", character_id, exc)

    async def _mark_requires_reconciliation(
        self,
        character_id: UUID,
        result: CharacterInventorySyncResult,
        metadata: dict[str, Any],
    ) -> None:
        self._db.add(
            InventoryReconciliationRow(
                id=new_uuid7(),
                character_id=character_id,
                status="REQUIRES_RECONCILIATION",
                severity="WARNING",
                triggered_by_type="SYSTEM",
                triggered_by_id="inventory-sync",
                correlation_id=str(metadata.get("correlationId") or metadata.get("tradeSessionId") or ""),
                metadata_json={
                    **{k: v for k, v in metadata.items() if k != "characterId"},
                    "errorCode": result.error_code,
                    "offline": result.offline,
                    "profileId": result.profile_id,
                },
            )
        )
        await self._db.flush()
