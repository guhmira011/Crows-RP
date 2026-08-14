"""TradeService — state machine autoritativa de troca entre personagens."""

from __future__ import annotations

import logging
from datetime import timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import Settings, get_settings
from app.core.ids import new_uuid7
from app.core.security_utils import ensure_utc, utcnow
from app.domain.inventory.enums import CreatedByType, InventoryTransactionType
from app.domain.inventory.errors import (
    CHARACTER_NOT_FOUND,
    INSUFFICIENT_AVAILABLE_QUANTITY,
    INVALID_QUANTITY,
    ITEM_DISABLED,
    ITEM_NOT_REGISTERED,
    QUANTITY_LIMIT,
    STALE_TRADE_REVISION,
    TRADE_ALREADY_ACTIVE,
    TRADE_ALREADY_COMPLETED,
    TRADE_CANNOT_CANCEL_SETTLING,
    TRADE_INVALID_STATE,
    TRADE_NOT_FOUND,
    TRADE_NOT_PARTICIPANT,
    TRADE_SELF_DENIED,
    InventoryError,
)
from app.domain.inventory.item_matching import NormalizedItemReference, normalize_item_reference
from app.domain.trade.enums import (
    TERMINAL_TRADE_STATES,
    TradeCancelReason,
    TradeSessionState,
)
from app.models import Character, CharacterStatus
from app.models.inventory import CharacterInventoryEntry, InventoryTransactionRow, InventoryTransactionStatusDb
from app.models.trade import TradeActiveLockRow, TradeOfferItemRow, TradeParticipantRow, TradeSessionRow
from app.services.inventory.catalog import ItemCatalogService
from app.services.inventory.lock import InventoryDistributedLock
from app.services.inventory.store import AuthoritativeInventoryStore
from app.services.inventory.sync import InventorySyncService
from app.services.inventory.transactions import InventoryOperationActor, InventoryTransactionService

logger = logging.getLogger(__name__)

MAX_TRADE_QUANTITY = 100_000
GOLD_ITEM_ID = "Skyrim.esm:0000000F"

# Nomes estáveis na UI de troca (evita Unknown / EN divergente do menu nativo PT).
_TRADE_DISPLAY_NAME_OVERRIDES: dict[str, str] = {
    GOLD_ITEM_ID: "Ouro",
    "Skyrim.esm:0000000A": "Gazua",
}


class TradeService:
    def __init__(
        self,
        db: AsyncSession,
        redis: Any,
        transactions: InventoryTransactionService,
        *,
        catalog: ItemCatalogService | None = None,
        lock: InventoryDistributedLock | None = None,
        settings: Settings | None = None,
        sync: InventorySyncService | None = None,
    ) -> None:
        self._db = db
        self._redis = redis
        self._tx = transactions
        self._catalog = catalog or ItemCatalogService(db)
        self._lock = lock or InventoryDistributedLock(redis)
        self._store = AuthoritativeInventoryStore(db)
        self._settings = settings or get_settings()
        self._sync = sync
        self.fail_after_consume_for_tests = False

    def bind_sync(self, sync: InventorySyncService) -> None:
        """Injeta InventorySyncService (rota HTTP / testes) para projeção pós-commit."""
        self._sync = sync

    async def expire_stale(self) -> int:
        now = utcnow()
        healed = await self.heal_orphan_locks()
        rows = list(
            (
                await self._db.scalars(
                    select(TradeSessionRow).where(
                        TradeSessionRow.state.in_(
                            [TradeSessionState.PENDING.value, TradeSessionState.NEGOTIATING.value]
                        ),
                    )
                )
            ).all()
        )
        expired = 0
        for session in rows:
            if ensure_utc(session.expires_at) > now:
                continue
            locked = await self._lock_session(session.id)
            if locked is None:
                continue
            if locked.state not in {TradeSessionState.PENDING.value, TradeSessionState.NEGOTIATING.value}:
                continue
            if locked.expires_at is not None and ensure_utc(locked.expires_at) > now:
                continue
            await self._terminate(
                locked,
                TradeSessionState.EXPIRED,
                TradeCancelReason.EXPIRED,
            )
            expired += 1
            logger.info(
                "trade_expired trade_session_id=%s character_a=%s character_b=%s",
                locked.id,
                locked.character_a_id,
                locked.character_b_id,
            )
        if healed:
            logger.info("trade_orphan_locks_healed count=%s", healed)
        return expired

    async def heal_orphan_locks(self) -> int:
        """Remove locks apontando para sessão terminal/inexistente (evita TRADE_ALREADY_ACTIVE fantasma)."""
        locks = list((await self._db.scalars(select(TradeActiveLockRow))).all())
        healed = 0
        for lock in locks:
            session = await self._db.get(TradeSessionRow, lock.session_id)
            if session is None or session.state in {s.value for s in TERMINAL_TRADE_STATES}:
                await self._db.delete(lock)
                healed += 1
                logger.info(
                    "trade_orphan_lock_cleared character_id=%s session_id=%s state=%s",
                    lock.character_id,
                    lock.session_id,
                    getattr(session, "state", None),
                )
        if healed:
            await self._db.flush()
        return healed

    async def recover_settling(self) -> int:
        """Recupera sessões SETTLING após crash. Preferência: settlement+COMPLETED no mesmo commit."""
        rows = list(
            (
                await self._db.scalars(
                    select(TradeSessionRow).where(TradeSessionRow.state == TradeSessionState.SETTLING.value)
                )
            ).all()
        )
        recovered = 0
        for session in rows:
            locked = await self._lock_session(session.id)
            if locked is None or locked.state != TradeSessionState.SETTLING.value:
                continue
            applied = None
            if locked.settlement_id is not None:
                applied = await self._db.scalar(
                    select(InventoryTransactionRow).where(
                        InventoryTransactionRow.idempotency_key == f"trade-settle:{locked.settlement_id}",
                        InventoryTransactionRow.status == InventoryTransactionStatusDb.APPLIED,
                    )
                )
            if applied is None and locked.inventory_transaction_id is not None:
                applied = await self._db.get(InventoryTransactionRow, locked.inventory_transaction_id)
                if applied is not None and applied.status != InventoryTransactionStatusDb.APPLIED:
                    applied = None
            if applied is not None:
                locked.state = TradeSessionState.COMPLETED.value
                locked.completed_at = locked.completed_at or utcnow()
                locked.inventory_transaction_id = applied.id
                await self._clear_active_locks(locked.id)
                logger.info("trade_settlement_committed trade_session_id=%s recovery=1", locked.id)
            else:
                await self._terminate(
                    locked,
                    TradeSessionState.FAILED,
                    TradeCancelReason.RECOVERY,
                )
                logger.info("trade_settlement_failed trade_session_id=%s reason=RECOVERY", locked.id)
            recovered += 1
        return recovered

    async def request(
        self,
        *,
        character_a_id: UUID,
        character_b_id: UUID,
        actor: InventoryOperationActor,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        await self.expire_stale()
        await self.recover_settling()
        if character_a_id == character_b_id:
            raise InventoryError(TRADE_SELF_DENIED, "Não é possível negociar consigo mesmo")
        a = await self._require_character(character_a_id)
        b = await self._require_character(character_b_id)
        if a.status != CharacterStatus.active or b.status != CharacterStatus.active:
            raise InventoryError(TRADE_INVALID_STATE, "Personagem não pode negociar")

        key = (idempotency_key or "").strip() or f"trade-request:{character_a_id}:{character_b_id}:{new_uuid7()}"
        existing = await self._db.scalar(select(TradeSessionRow).where(TradeSessionRow.idempotency_key == key))
        if existing is not None:
            return await self.snapshot(existing.id, character_a_id)

        handles = await self._lock.acquire_many([character_a_id, character_b_id])
        try:
            pair = {character_a_id, character_b_id}
            for cid in (character_a_id, character_b_id):
                lock_row = await self._db.get(TradeActiveLockRow, cid)
                if lock_row is None:
                    continue
                locked_session = await self._db.get(TradeSessionRow, lock_row.session_id)
                if locked_session is None or locked_session.state in {s.value for s in TERMINAL_TRADE_STATES}:
                    await self._db.delete(lock_row)
                    await self._db.flush()
                    continue
                locked_pair = {locked_session.character_a_id, locked_session.character_b_id}
                # Mesmo par: reabre (reenvia invite) em vez de travar com TRADE_ALREADY_ACTIVE.
                if locked_pair == pair and locked_session.state in {
                    TradeSessionState.PENDING.value,
                    TradeSessionState.NEGOTIATING.value,
                }:
                    logger.info(
                        "trade_reopened trade_session_id=%s character_id=%s target=%s state=%s",
                        locked_session.id,
                        character_a_id,
                        character_b_id,
                        locked_session.state,
                    )
                    return await self.snapshot(locked_session.id, character_a_id)
                raise InventoryError(TRADE_ALREADY_ACTIVE, "Personagem já possui uma troca ativa")

            now = utcnow()
            invite_timeout = int(getattr(self._settings, "trade_invite_timeout_seconds", 60) or 60)
            session = TradeSessionRow(
                id=new_uuid7(),
                character_a_id=character_a_id,
                character_b_id=character_b_id,
                state=TradeSessionState.PENDING.value,
                revision=1,
                idempotency_key=key,
                expires_at=now + timedelta(seconds=invite_timeout),
                metadata_json={"requestedBy": str(character_a_id)},
            )
            self._db.add(session)
            await self._db.flush()
            self._db.add(
                TradeParticipantRow(
                    id=new_uuid7(),
                    session_id=session.id,
                    character_id=character_a_id,
                    role="A",
                    accepted_at=now,
                )
            )
            self._db.add(
                TradeParticipantRow(
                    id=new_uuid7(),
                    session_id=session.id,
                    character_id=character_b_id,
                    role="B",
                )
            )
            self._db.add(TradeActiveLockRow(character_id=character_a_id, session_id=session.id))
            self._db.add(TradeActiveLockRow(character_id=character_b_id, session_id=session.id))
            try:
                await self._db.flush()
            except IntegrityError as exc:
                await self._db.rollback()
                raise InventoryError(TRADE_ALREADY_ACTIVE, "Personagem já possui uma troca ativa") from exc
            logger.info(
                "trade_requested trade_session_id=%s character_id=%s target=%s invite_timeout=%s",
                session.id,
                character_a_id,
                character_b_id,
                invite_timeout,
            )
            _ = actor
            return await self.snapshot(session.id, character_a_id)
        finally:
            for handle in reversed(handles):
                await self._lock.release(handle)

    async def accept(self, session_id: UUID, character_id: UUID) -> dict[str, Any]:
        await self.expire_stale()
        session = await self._lock_session(session_id)
        self._require_invitee(session, character_id)
        self._require_state(session, TradeSessionState.PENDING)
        now = utcnow()
        if session.expires_at is not None and ensure_utc(session.expires_at) <= now:
            await self._terminate(session, TradeSessionState.EXPIRED, TradeCancelReason.EXPIRED)
            raise InventoryError(TRADE_INVALID_STATE, "Troca expirada")
        participant = self._participant(session, character_id)
        participant.accepted_at = now
        session.state = TradeSessionState.NEGOTIATING.value
        # Estende o timeout para a fase de oferta/confirmação.
        negotiate_timeout = int(getattr(self._settings, "trade_timeout_seconds", 300) or 300)
        session.expires_at = now + timedelta(seconds=negotiate_timeout)
        session.updated_at = now
        await self._db.flush()
        logger.info(
            "trade_accepted trade_session_id=%s character_id=%s revision=%s",
            session.id,
            character_id,
            session.revision,
        )
        return await self.snapshot(session.id, character_id)

    async def abort_undelivered_invite(self, session_id: UUID, character_id: UUID) -> dict[str, Any]:
        """Cancela PENDING quando o gamemode não consegue entregar trade:invite ao alvo."""
        await self.expire_stale()
        session = await self._lock_session(session_id)
        self._require_participant(session, character_id)
        if session.state != TradeSessionState.PENDING.value:
            return await self.snapshot(session.id, character_id)
        await self._terminate(session, TradeSessionState.CANCELLED, TradeCancelReason.INVITE_UNDELIVERED)
        logger.info(
            "trade_invite_undelivered trade_session_id=%s character_id=%s",
            session.id,
            character_id,
        )
        return await self.snapshot(session.id, character_id)

    async def decline(self, session_id: UUID, character_id: UUID) -> dict[str, Any]:
        await self.expire_stale()
        session = await self._lock_session(session_id)
        self._require_invitee(session, character_id)
        self._require_state(session, TradeSessionState.PENDING)
        await self._terminate(session, TradeSessionState.CANCELLED, TradeCancelReason.DECLINED)
        logger.info(
            "trade_declined trade_session_id=%s character_id=%s",
            session.id,
            character_id,
        )
        return await self.snapshot(session.id, character_id)

    async def cancel(self, session_id: UUID, character_id: UUID) -> dict[str, Any]:
        await self.expire_stale()
        session = await self._lock_session(session_id)
        self._require_participant(session, character_id)
        if session.state == TradeSessionState.SETTLING.value:
            raise InventoryError(TRADE_CANNOT_CANCEL_SETTLING, "Não é possível cancelar durante o settlement")
        if session.state in {s.value for s in TERMINAL_TRADE_STATES}:
            if session.state == TradeSessionState.COMPLETED.value:
                raise InventoryError(TRADE_ALREADY_COMPLETED, "Troca já concluída")
            return await self.snapshot(session.id, character_id)
        if session.state not in {TradeSessionState.PENDING.value, TradeSessionState.NEGOTIATING.value}:
            raise InventoryError(TRADE_INVALID_STATE, "Estado não permite cancelamento")
        await self._terminate(session, TradeSessionState.CANCELLED, TradeCancelReason.CANCELLED_BY_PARTICIPANT)
        logger.info(
            "trade_cancelled trade_session_id=%s character_id=%s reason=%s",
            session.id,
            character_id,
            TradeCancelReason.CANCELLED_BY_PARTICIPANT.value,
        )
        return await self.snapshot(session.id, character_id)

    async def get_active(self, character_id: UUID) -> dict[str, Any] | None:
        """Snapshot da troca ativa do personagem, se houver."""
        await self.expire_stale()
        lock_row = await self._db.get(TradeActiveLockRow, character_id)
        if lock_row is None:
            return None
        try:
            return await self.snapshot(lock_row.session_id, character_id)
        except InventoryError:
            return None

    async def on_disconnect(self, character_id: UUID) -> dict[str, Any] | None:
        await self.expire_stale()
        lock_row = await self._db.get(TradeActiveLockRow, character_id)
        if lock_row is None:
            return None
        session = await self._lock_session(lock_row.session_id)
        if session.state == TradeSessionState.SETTLING.value:
            logger.info(
                "trade_disconnect_ignored trade_session_id=%s character_id=%s state=SETTLING",
                session.id,
                character_id,
            )
            return await self.snapshot(session.id, character_id)
        if session.state in {TradeSessionState.PENDING.value, TradeSessionState.NEGOTIATING.value}:
            await self._terminate(session, TradeSessionState.CANCELLED, TradeCancelReason.DISCONNECT)
            logger.info(
                "trade_cancelled trade_session_id=%s character_id=%s reason=%s",
                session.id,
                character_id,
                TradeCancelReason.DISCONNECT.value,
            )
            return await self.snapshot(session.id, character_id)
        return await self.snapshot(session.id, character_id)

    async def add_item(
        self,
        *,
        session_id: UUID,
        character_id: UUID,
        item_id: str,
        quantity: int,
        expected_revision: int,
        actor: InventoryOperationActor,
    ) -> dict[str, Any]:
        await self.expire_stale()
        self._require_positive_quantity(quantity)
        ref = self._parse_item(item_id)
        try:
            await self._catalog.validate_item_definition(ref, source=InventoryTransactionType.TRADE, quantity=quantity)
        except InventoryError as exc:
            # Grant admin / catálogo incompleto: se o item já está no inventário autoritativo, permite.
            if exc.code not in {ITEM_NOT_REGISTERED, ITEM_DISABLED}:
                raise
            owned = await self._store.get_entry(character_id, ref, for_update=False)
            if owned is None or int(owned.quantity) <= 0:
                raise
            logger.info(
                "trade_add_soft_catalog character_id=%s item=%s code=%s",
                character_id,
                ref.canonical_id,
                exc.code,
            )
        handle = await self._lock.acquire(character_id)
        try:
            session = await self._lock_session(session_id)
            self._require_participant(session, character_id)
            self._require_state(session, TradeSessionState.NEGOTIATING)
            self._require_revision(session, expected_revision)
            await self._store.reserve(character_id, ref, quantity)
            offers = await self._list_offers(session.id)
            offer = next(
                (
                    o
                    for o in offers
                    if o.owner_character_id == character_id and o.canonical_item_id == ref.canonical_id
                ),
                None,
            )
            if offer is None:
                offer = TradeOfferItemRow(
                    id=new_uuid7(),
                    session_id=session.id,
                    owner_character_id=character_id,
                    canonical_item_id=ref.canonical_id,
                    base_id=ref.base_id,
                    plugin_name=ref.plugin,
                    quantity=quantity,
                )
                self._db.add(offer)
                session.offers.append(offer)
            else:
                offer.quantity = int(offer.quantity) + quantity
            self._bump_revision(session)
            await self._db.flush()
            logger.info(
                "trade_item_reserved trade_session_id=%s character_id=%s item_id=%s quantity=%s revision=%s",
                session.id,
                character_id,
                ref.canonical_id,
                quantity,
                session.revision,
            )
            logger.info(
                "trade_offer_changed trade_session_id=%s character_id=%s revision=%s",
                session.id,
                character_id,
                session.revision,
            )
            _ = actor
            return await self.snapshot(session.id, character_id)
        finally:
            await self._lock.release(handle)

    async def remove_item(
        self,
        *,
        session_id: UUID,
        character_id: UUID,
        item_id: str,
        quantity: int | None,
        expected_revision: int,
        actor: InventoryOperationActor,
    ) -> dict[str, Any]:
        await self.expire_stale()
        ref = self._parse_item(item_id)
        handle = await self._lock.acquire(character_id)
        try:
            session = await self._lock_session(session_id)
            self._require_participant(session, character_id)
            self._require_state(session, TradeSessionState.NEGOTIATING)
            self._require_revision(session, expected_revision)
            offers = await self._list_offers(session.id)
            offer = next(
                (
                    o
                    for o in offers
                    if o.owner_character_id == character_id and o.canonical_item_id == ref.canonical_id
                ),
                None,
            )
            if offer is None:
                raise InventoryError(INSUFFICIENT_AVAILABLE_QUANTITY, "Item não está na oferta")
            release_qty = int(offer.quantity) if quantity is None else int(quantity)
            if release_qty <= 0:
                raise InventoryError(INVALID_QUANTITY, "Quantidade inválida")
            if release_qty > int(offer.quantity):
                raise InventoryError(INSUFFICIENT_AVAILABLE_QUANTITY, "Quantidade maior que a oferta")
            await self._store.release(character_id, ref, release_qty)
            remaining = int(offer.quantity) - release_qty
            if remaining <= 0:
                await self._db.delete(offer)
            else:
                offer.quantity = remaining
            self._bump_revision(session)
            await self._db.flush()
            logger.info(
                "trade_item_released trade_session_id=%s character_id=%s item_id=%s quantity=%s revision=%s",
                session.id,
                character_id,
                ref.canonical_id,
                release_qty,
                session.revision,
            )
            logger.info(
                "trade_offer_changed trade_session_id=%s character_id=%s revision=%s",
                session.id,
                character_id,
                session.revision,
            )
            _ = actor
            return await self.snapshot(session.id, character_id)
        finally:
            await self._lock.release(handle)

    async def confirm(
        self,
        *,
        session_id: UUID,
        character_id: UUID,
        revision: int,
        actor: InventoryOperationActor,
    ) -> dict[str, Any]:
        await self.expire_stale()
        session = await self._lock_session(session_id)
        self._require_participant(session, character_id)
        if session.state == TradeSessionState.COMPLETED.value:
            return await self.snapshot(session.id, character_id)
        self._require_state(session, TradeSessionState.NEGOTIATING)
        self._require_revision(session, revision)
        participant = self._participant(session, character_id)
        if participant.confirmed_revision == session.revision:
            logger.info(
                "trade_confirmed trade_session_id=%s character_id=%s revision=%s duplicate=1",
                session.id,
                character_id,
                revision,
            )
            return await self.snapshot(session.id, character_id)
        participant.confirmed_revision = session.revision
        participant.confirmed_at = utcnow()
        await self._db.flush()
        logger.info(
            "trade_confirmed trade_session_id=%s character_id=%s revision=%s",
            session.id,
            character_id,
            session.revision,
        )
        if self._both_confirmed(session):
            return await self._settle(session, actor, viewer_id=character_id)
        return await self.snapshot(session.id, character_id)

    async def snapshot(self, session_id: UUID, viewer_id: UUID) -> dict[str, Any]:
        session = await self._load_session(session_id, for_update=False)
        self._require_participant(session, viewer_id)
        other_id = session.character_b_id if viewer_id == session.character_a_id else session.character_a_id
        mine = self._participant(session, viewer_id)
        theirs = self._participant(session, other_id)
        offers = await self._list_offers(session.id)
        my_offer = [await self._present_offer(o) for o in offers if o.owner_character_id == viewer_id]
        their_offer = [await self._present_offer(o) for o in offers if o.owner_character_id == other_id]
        me_char = await self._require_character(viewer_id)
        other_char = await self._require_character(other_id)
        return {
            "sessionId": str(session.id),
            "state": session.state,
            "revision": int(session.revision),
            "viewerCharacterId": str(viewer_id),
            "characterAId": str(session.character_a_id),
            "characterBId": str(session.character_b_id),
            "expiresAt": session.expires_at.isoformat() if session.expires_at else None,
            "settlementId": str(session.settlement_id) if session.settlement_id else None,
            "inventoryTransactionId": str(session.inventory_transaction_id)
            if session.inventory_transaction_id
            else None,
            "cancelReason": session.cancel_reason,
            "me": {"characterId": str(viewer_id), "name": me_char.name},
            "otherPlayer": {"characterId": str(other_id), "name": other_char.name},
            "myOffer": my_offer,
            "theirOffer": their_offer,
            "myConfirmed": mine.confirmed_revision == session.revision,
            "theirConfirmed": theirs.confirmed_revision == session.revision,
            "myConfirmedRevision": mine.confirmed_revision,
            "theirConfirmedRevision": theirs.confirmed_revision,
            "myInventory": await self._present_inventory(viewer_id),
            "goldItemId": GOLD_ITEM_ID,
        }

    async def _settle(
        self,
        session: TradeSessionRow,
        actor: InventoryOperationActor,
        *,
        viewer_id: UUID,
    ) -> dict[str, Any]:
        if session.state == TradeSessionState.COMPLETED.value:
            return await self.snapshot(session.id, viewer_id)
        if not self._both_confirmed(session):
            raise InventoryError(TRADE_INVALID_STATE, "Ambos precisam confirmar a mesma revision")

        handles = await self._lock.acquire_many([session.character_a_id, session.character_b_id])
        try:
            session = await self._lock_session(session.id)
            if session.state == TradeSessionState.COMPLETED.value:
                return await self.snapshot(session.id, viewer_id)
            self._require_state(session, TradeSessionState.NEGOTIATING)
            if not self._both_confirmed(session):
                raise InventoryError(STALE_TRADE_REVISION, "Confirmações não correspondem à revision atual")

            for cid in sorted([session.character_a_id, session.character_b_id], key=str):
                await self._db.scalar(select(Character).where(Character.id == cid).with_for_update())

            a_offers = await self._validated_offers(session.id, session.character_a_id)
            b_offers = await self._validated_offers(session.id, session.character_b_id)

            settlement_id = session.settlement_id or new_uuid7()
            session.settlement_id = settlement_id
            session.state = TradeSessionState.SETTLING.value
            session.settling_at = utcnow()
            await self._db.flush()
            logger.info(
                "trade_settlement_started trade_session_id=%s revision=%s settlement_id=%s",
                session.id,
                session.revision,
                settlement_id,
            )
            try:
                result = await self._tx.settle_trade(
                    trade_session_id=session.id,
                    settlement_id=settlement_id,
                    character_a_id=session.character_a_id,
                    character_b_id=session.character_b_id,
                    a_offers=a_offers,
                    b_offers=b_offers,
                    actor=actor,
                    correlation_id=str(session.id),
                    fail_after_consume=self.fail_after_consume_for_tests,
                )
            except InventoryError:
                logger.info("trade_settlement_failed trade_session_id=%s", session.id)
                raise

            session.state = TradeSessionState.COMPLETED.value
            session.completed_at = utcnow()
            session.inventory_transaction_id = result["transactionId"]
            await self._clear_active_locks(session.id)
            await self._db.flush()
            logger.info(
                "trade_settlement_committed trade_session_id=%s settlement_id=%s transaction_id=%s",
                session.id,
                settlement_id,
                result["transactionId"],
            )
            snap = await self.snapshot(session.id, viewer_id)
            snap["idempotentReplay"] = bool(result.get("idempotentReplay"))
            # Sync runtime somente APÓS commit externo (confirm route / test helper).
            characters = result.get("charactersToSync") or [
                session.character_a_id,
                session.character_b_id,
            ]
            snap["pendingSyncCharacterIds"] = [str(c) for c in characters]
            snap["settlementId"] = str(result.get("settlementId") or settlement_id)
            snap["inventoryTransactionId"] = str(result["transactionId"])
            snap["projections"] = {}
            return snap
        finally:
            for handle in reversed(handles):
                await self._lock.release(handle)

    async def sync_settlement_projections(self, snap: dict[str, Any]) -> dict[str, Any]:
        """Após COMMIT do settlement: projeta inventário autoritativo → SkyMP para A e B.

        Reutiliza InventorySyncService (mesmo replace usado no character-ready).
        Falha de projeção NÃO reverte o trade — marca REQUIRES_RECONCILIATION.
        """
        if self._sync is None:
            raise RuntimeError("InventorySyncService não configurado no TradeService")
        pending = snap.get("pendingSyncCharacterIds") or []
        if not pending:
            snap["projections"] = snap.get("projections") or {}
            return snap
        character_ids = [UUID(str(c)) for c in pending]
        logger.info(
            "trade_inventory_sync_started trade_session_id=%s characters=%s",
            snap.get("sessionId"),
            pending,
        )
        projections = await self._sync.sync_many_characters(
            character_ids,
            metadata={
                "source": "trade-settlement",
                "tradeSessionId": str(snap.get("sessionId") or ""),
                "settlementId": str(snap.get("settlementId") or ""),
                "transactionId": str(snap.get("inventoryTransactionId") or ""),
                "correlationId": str(snap.get("sessionId") or ""),
            },
        )
        snap["projections"] = projections
        snap.pop("pendingSyncCharacterIds", None)
        logger.info(
            "trade_inventory_sync_completed trade_session_id=%s projections=%s",
            snap.get("sessionId"),
            {cid: {"success": p.get("success"), "offline": p.get("offline"), "recon": p.get("requiresReconciliation")} for cid, p in projections.items()},
        )
        # Snapshot de inventário na UI deve refletir o DB pós-settlement (já lido em snapshot).
        # Re-lê myInventory para o viewer após sync (apresentação; runtime já projetado).
        viewer = snap.get("viewerCharacterId")
        if viewer:
            try:
                snap["myInventory"] = await self._present_inventory(UUID(str(viewer)))
            except (TypeError, ValueError):
                pass
        return snap

    async def _validated_offers(
        self,
        session_id: UUID,
        owner_id: UUID,
    ) -> list[tuple[NormalizedItemReference, int]]:
        offers = await self._list_offers(session_id)
        out: list[tuple[NormalizedItemReference, int]] = []
        for offer in sorted(
            (o for o in offers if o.owner_character_id == owner_id),
            key=lambda o: (str(o.owner_character_id), o.canonical_item_id),
        ):
            qty = int(offer.quantity)
            if qty <= 0:
                raise InventoryError(INVALID_QUANTITY, "Oferta com quantidade inválida")
            ref = normalize_item_reference(canonical_id=offer.canonical_item_id, base_id=offer.base_id)
            try:
                await self._catalog.validate_item_definition(ref, source=InventoryTransactionType.TRADE, quantity=qty)
            except InventoryError as exc:
                if exc.code not in {ITEM_NOT_REGISTERED, ITEM_DISABLED}:
                    raise
                # Já reservado na oferta — settlement não pode falhar por catálogo.
                logger.info(
                    "trade_settle_soft_catalog session=%s item=%s code=%s",
                    session_id,
                    ref.canonical_id,
                    exc.code,
                )
            row = await self._store.get_entry(owner_id, ref, for_update=True)
            if row is None or int(row.quantity) < qty or int(row.reserved_quantity or 0) < qty:
                raise InventoryError(INSUFFICIENT_AVAILABLE_QUANTITY, "Reserva inválida no settlement")
            out.append((ref, qty))
        return out

    async def _terminate(
        self,
        session: TradeSessionRow,
        state: TradeSessionState,
        reason: TradeCancelReason,
    ) -> None:
        if session.state in {s.value for s in TERMINAL_TRADE_STATES}:
            return
        if session.state == TradeSessionState.NEGOTIATING.value:
            await self._release_all_reservations(session)
        session.state = state.value
        session.cancel_reason = reason.value
        session.cancelled_at = utcnow()
        await self._clear_active_locks(session.id)
        await self._db.flush()

    async def _release_all_reservations(self, session: TradeSessionRow) -> None:
        offers = await self._list_offers(session.id)
        for offer in offers:
            ref = normalize_item_reference(canonical_id=offer.canonical_item_id, base_id=offer.base_id)
            await self._store.release(offer.owner_character_id, ref, int(offer.quantity))
        for offer in offers:
            await self._db.delete(offer)
        await self._db.flush()

    async def _list_offers(self, session_id: UUID) -> list[TradeOfferItemRow]:
        return list(
            (
                await self._db.scalars(
                    select(TradeOfferItemRow)
                    .where(TradeOfferItemRow.session_id == session_id)
                    .order_by(TradeOfferItemRow.canonical_item_id.asc())
                )
            ).all()
        )

    async def _list_participants(self, session_id: UUID) -> list[TradeParticipantRow]:
        return list(
            (
                await self._db.scalars(
                    select(TradeParticipantRow).where(TradeParticipantRow.session_id == session_id)
                )
            ).all()
        )

    async def _clear_active_locks(self, session_id: UUID) -> None:
        rows = list(
            (await self._db.scalars(select(TradeActiveLockRow).where(TradeActiveLockRow.session_id == session_id))).all()
        )
        for row in rows:
            await self._db.delete(row)
        await self._db.flush()

    def _bump_revision(self, session: TradeSessionRow) -> None:
        session.revision = int(session.revision) + 1
        session.updated_at = utcnow()
        for participant in session.participants:
            participant.confirmed_revision = None
            participant.confirmed_at = None

    def _both_confirmed(self, session: TradeSessionRow) -> bool:
        if len(session.participants) < 2:
            return False
        return all(p.confirmed_revision == session.revision for p in session.participants)

    async def _lock_session(self, session_id: UUID) -> TradeSessionRow:
        return await self._load_session(session_id, for_update=True)

    async def _load_session(self, session_id: UUID, *, for_update: bool) -> TradeSessionRow:
        stmt = (
            select(TradeSessionRow)
            .where(TradeSessionRow.id == session_id)
            .options(
                selectinload(TradeSessionRow.participants),
                selectinload(TradeSessionRow.offers),
            )
        )
        if for_update:
            stmt = stmt.with_for_update()
        session = await self._db.scalar(stmt)
        if session is None:
            raise InventoryError(TRADE_NOT_FOUND, "Troca não encontrada")
        return session

    async def _require_character(self, character_id: UUID) -> Character:
        character = await self._db.get(Character, character_id)
        if character is None:
            raise InventoryError(CHARACTER_NOT_FOUND, "Personagem não encontrado")
        return character

    def _require_participant(self, session: TradeSessionRow, character_id: UUID) -> TradeParticipantRow:
        return self._participant(session, character_id)

    def _require_invitee(self, session: TradeSessionRow, character_id: UUID) -> None:
        if character_id != session.character_b_id:
            raise InventoryError(TRADE_NOT_PARTICIPANT, "Somente o destinatário pode aceitar ou recusar")

    def _participant(self, session: TradeSessionRow, character_id: UUID) -> TradeParticipantRow:
        for row in session.participants:
            if row.character_id == character_id:
                return row
        raise InventoryError(TRADE_NOT_PARTICIPANT, "Personagem não participa desta troca")

    def _require_state(self, session: TradeSessionRow, expected: TradeSessionState) -> None:
        if session.state != expected.value:
            if session.state == TradeSessionState.COMPLETED.value:
                raise InventoryError(TRADE_ALREADY_COMPLETED, "Troca já concluída")
            if session.state == TradeSessionState.SETTLING.value and expected != TradeSessionState.SETTLING:
                raise InventoryError(TRADE_CANNOT_CANCEL_SETTLING, "Troca em settlement")
            raise InventoryError(TRADE_INVALID_STATE, f"Estado inválido: {session.state}")

    def _require_revision(self, session: TradeSessionRow, expected: int) -> None:
        if int(expected) != int(session.revision):
            raise InventoryError(STALE_TRADE_REVISION, "Revision da troca está desatualizada")

    def _require_positive_quantity(self, quantity: int) -> None:
        if int(quantity) <= 0:
            raise InventoryError(INVALID_QUANTITY, "Quantidade deve ser positiva")
        if int(quantity) > MAX_TRADE_QUANTITY:
            raise InventoryError(QUANTITY_LIMIT, "Quantidade excede o limite")

    def _parse_item(self, item_id: str) -> NormalizedItemReference:
        return normalize_item_reference(canonical_id=str(item_id))

    def _offer_out(self, offer: TradeOfferItemRow) -> dict[str, Any]:
        return {
            "itemId": offer.canonical_item_id,
            "quantity": int(offer.quantity),
            "baseId": int(offer.base_id),
        }

    async def _present_offer(self, offer: TradeOfferItemRow) -> dict[str, Any]:
        ref = normalize_item_reference(canonical_id=offer.canonical_item_id, base_id=offer.base_id)
        item = await self._catalog.resolve(ref.base_id, plugin_name=ref.plugin_name)
        out = self._offer_out(offer)
        out["displayName"] = self._trade_display_name(offer.canonical_item_id, item.display_name)
        out["stackable"] = bool(item.stackable)
        out["isGold"] = offer.canonical_item_id == GOLD_ITEM_ID
        out["weight"] = item.weight
        out["baseValue"] = item.base_value
        return out

    async def _present_inventory(self, character_id: UUID) -> list[dict[str, Any]]:
        rows = await self._store.list_entries(character_id)
        out: list[dict[str, Any]] = []
        for row in rows:
            qty = int(row.quantity)
            if qty <= 0:
                continue
            reserved = int(row.reserved_quantity or 0)
            ref = normalize_item_reference(canonical_id=row.canonical_item_id, base_id=row.base_id)
            item = await self._catalog.resolve(ref.base_id, plugin_name=ref.plugin_name)
            # Se o personagem já possui o item no inventário autoritativo, permite oferecer
            # mesmo com catálogo incompleto (evita ITEM_NOT_REGISTERED na UI vs grant admin).
            in_auth = True
            tradable = bool((item.tradable or in_auth) and not item.quest_item and (item.enabled or in_auth))
            if item.is_unknown:
                tradable = True
            out.append(
                {
                    "itemId": row.canonical_item_id,
                    "baseId": int(row.base_id),
                    "displayName": self._trade_display_name(row.canonical_item_id, item.display_name),
                    "quantity": qty,
                    "reservedQuantity": reserved,
                    "availableQuantity": max(0, qty - reserved),
                    "tradable": tradable,
                    "stackable": bool(item.stackable if not item.is_unknown else True),
                    "isGold": row.canonical_item_id == GOLD_ITEM_ID,
                    "weight": item.weight,
                    "baseValue": item.base_value,
                }
            )
        return out

    def _trade_display_name(self, canonical_id: str, catalog_name: str | None) -> str:
        override = _TRADE_DISPLAY_NAME_OVERRIDES.get(str(canonical_id))
        if override:
            return override
        name = (catalog_name or "").strip()
        if not name or name.startswith("Unknown Item"):
            return str(canonical_id)
        return name
