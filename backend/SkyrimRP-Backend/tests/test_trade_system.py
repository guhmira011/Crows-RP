"""Trade System autoritativo — reserva, revision, settlement atômico, concorrência."""

from __future__ import annotations

from datetime import timedelta
from uuid import UUID

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.inventory.fake import FakeGameInventoryAdapter
from app.api.dependencies import set_inventory_adapter_override
from app.core.ids import new_uuid7
from app.core.security_utils import ensure_utc, utcnow
from app.domain.inventory.enums import CreatedByType
from app.domain.inventory.errors import (
    INSUFFICIENT_AVAILABLE_QUANTITY,
    ITEM_NOT_REGISTERED,
    ITEM_NOT_TRADEABLE,
    STALE_TRADE_REVISION,
    TRADE_ALREADY_ACTIVE,
    TRADE_SELF_DENIED,
    InventoryError,
)
from app.domain.inventory.item_matching import normalize_item_reference
from app.domain.trade.enums import TradeCancelReason, TradeSessionState
from app.models import Account, AccountStatus, Character, CharacterStatus, EngineProfile
from app.models.inventory import CharacterInventoryEntry, InventoryReconciliationRow, InventoryTransactionRow
from app.models.trade import TradeActiveLockRow, TradeSessionRow
from app.security.password import PasswordService
from app.services.inventory.catalog import ItemCatalogService
from app.services.inventory.store import AuthoritativeInventoryStore
from app.services.inventory.sync import InventorySyncService
from app.services.inventory.transactions import InventoryOperationActor, InventoryTransactionService
from app.services.trade import TradeService

GOLD = "Skyrim.esm:0000000F"
SWORD = "Skyrim.esm:000139B9"
GOLD_BASE = 15
SWORD_BASE = 80313


@pytest.fixture
def fake_adapter():
    adapter = FakeGameInventoryAdapter()
    set_inventory_adapter_override(adapter)
    yield adapter
    set_inventory_adapter_override(None)


def _actor() -> InventoryOperationActor:
    return InventoryOperationActor(created_by_type=CreatedByType.SYSTEM, created_by_id="sys")


async def _character(db: AsyncSession, name: str, profile_id: int) -> Character:
    account = Account(
        id=new_uuid7(),
        username=f"u_{name.lower()}",
        email=f"{name.lower()}@example.com",
        password_hash=PasswordService().hash_password("senha-segura-10"),
        status=AccountStatus.active,
    )
    db.add(account)
    await db.flush()
    character = Character(
        id=new_uuid7(),
        account_id=account.id,
        slot_number=1,
        name=name,
        status=CharacterStatus.active,
    )
    db.add(character)
    await db.flush()
    db.add(EngineProfile(character_id=character.id, server_id="skyrp-local-1", profile_id=profile_id))
    await db.commit()
    return character


def _services(
    db: AsyncSession, redis, adapter: FakeGameInventoryAdapter
) -> tuple[InventoryTransactionService, TradeService, InventorySyncService]:
    tx = InventoryTransactionService(db, redis, adapter)
    sync = InventorySyncService(db, redis, adapter)
    trade = TradeService(db, redis, tx, sync=sync)
    return tx, trade, sync


async def _online(redis, adapter: FakeGameInventoryAdapter, character: Character, profile_id: int) -> None:
    await redis.set(f"presence:character:{character.id}", "1")
    adapter.seed(profile_id, [], online=True)


async def _grant(tx: InventoryTransactionService, character_id: UUID, base_id: int, qty: int, key: str) -> None:
    result = await tx.grant_item(
        character_id=character_id,
        item={"baseId": base_id},
        quantity=qty,
        actor=_actor(),
        reason="seed trade",
        idempotency_key=key,
    )
    assert result.status in {"APPLIED", "REQUIRES_RECONCILIATION"}


async def _qty(db: AsyncSession, character_id: UUID, canonical: str) -> tuple[int, int]:
    store = AuthoritativeInventoryStore(db)
    ref = normalize_item_reference(canonical_id=canonical)
    row = await store.get_entry(character_id, ref)
    if row is None:
        return 0, 0
    return int(row.quantity), int(row.reserved_quantity or 0)


async def _open_trade(trade: TradeService, a: Character, b: Character) -> dict:
    snap = await trade.request(character_a_id=a.id, character_b_id=b.id, actor=_actor())
    snap = await trade.accept(UUID(snap["sessionId"]), b.id)
    return snap


async def _settle_both(
    trade: TradeService,
    db: AsyncSession,
    *,
    sid: UUID,
    a: Character,
    b: Character,
    revision: int,
) -> dict:
    """Confirma ambos + COMMIT + sync pós-settlement (pipeline de produção)."""
    await trade.confirm(session_id=sid, character_id=a.id, revision=revision, actor=_actor())
    snap = await trade.confirm(session_id=sid, character_id=b.id, revision=revision, actor=_actor())
    await db.commit()
    if snap.get("pendingSyncCharacterIds"):
        snap = await trade.sync_settlement_projections(snap)
        await db.commit()
    return snap


@pytest.mark.asyncio
async def test_create_trade_success(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "TradeA1", 8101)
    b = await _character(db_session, "TradeB1", 8102)
    _tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    snap = await trade.request(character_a_id=a.id, character_b_id=b.id, actor=_actor())
    assert snap["state"] == TradeSessionState.PENDING.value
    assert snap["revision"] == 1


@pytest.mark.asyncio
async def test_create_trade_self_denied(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "TradeSelf", 8103)
    _tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    with pytest.raises(InventoryError) as ei:
        await trade.request(character_a_id=a.id, character_b_id=a.id, actor=_actor())
    assert ei.value.code == TRADE_SELF_DENIED


@pytest.mark.asyncio
async def test_create_trade_already_active(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "TradeBusyA", 8104)
    b = await _character(db_session, "TradeBusyB", 8105)
    c = await _character(db_session, "TradeBusyC", 8106)
    _tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    await trade.request(character_a_id=a.id, character_b_id=b.id, actor=_actor())
    await db_session.commit()
    with pytest.raises(InventoryError) as ei:
        await trade.request(character_a_id=a.id, character_b_id=c.id, actor=_actor())
    assert ei.value.code == TRADE_ALREADY_ACTIVE


@pytest.mark.asyncio
async def test_same_pair_request_reopens_pending(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "ReopenA", 8201)
    b = await _character(db_session, "ReopenB", 8202)
    _tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    first = await trade.request(character_a_id=a.id, character_b_id=b.id, actor=_actor())
    await db_session.commit()
    second = await trade.request(character_a_id=a.id, character_b_id=b.id, actor=_actor())
    assert second["sessionId"] == first["sessionId"]
    assert second["state"] == TradeSessionState.PENDING.value


@pytest.mark.asyncio
async def test_pending_uses_invite_timeout(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "InviteToA", 8203)
    b = await _character(db_session, "InviteToB", 8204)
    _tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    snap = await trade.request(character_a_id=a.id, character_b_id=b.id, actor=_actor())
    session = await db_session.get(TradeSessionRow, UUID(snap["sessionId"]))
    assert session is not None
    # Convite: ~60s (não 300s de negociação)
    delta = (ensure_utc(session.expires_at) - utcnow()).total_seconds()
    assert 20 < delta <= 70


@pytest.mark.asyncio
async def test_accept_extends_timeout_to_negotiate(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "ExtA", 8205)
    b = await _character(db_session, "ExtB", 8206)
    _tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    snap = await trade.request(character_a_id=a.id, character_b_id=b.id, actor=_actor())
    snap = await trade.accept(UUID(snap["sessionId"]), b.id)
    session = await db_session.get(TradeSessionRow, UUID(snap["sessionId"]))
    assert session is not None
    assert session.state == TradeSessionState.NEGOTIATING.value
    delta = (ensure_utc(session.expires_at) - utcnow()).total_seconds()
    assert 200 < delta <= 310


@pytest.mark.asyncio
async def test_abort_undelivered_invite_releases_locks(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "AbortA", 8207)
    b = await _character(db_session, "AbortB", 8208)
    _tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    snap = await trade.request(character_a_id=a.id, character_b_id=b.id, actor=_actor())
    sid = UUID(snap["sessionId"])
    out = await trade.abort_undelivered_invite(sid, a.id)
    assert out["state"] == TradeSessionState.CANCELLED.value
    session = await db_session.get(TradeSessionRow, sid)
    assert session is not None
    assert session.cancel_reason == TradeCancelReason.INVITE_UNDELIVERED.value
    assert await db_session.get(TradeActiveLockRow, a.id) is None
    assert await db_session.get(TradeActiveLockRow, b.id) is None


@pytest.mark.asyncio
async def test_heal_orphan_locks(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "OrphanA", 8209)
    b = await _character(db_session, "OrphanB", 8210)
    _tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    snap = await trade.request(character_a_id=a.id, character_b_id=b.id, actor=_actor())
    sid = UUID(snap["sessionId"])
    session = await db_session.get(TradeSessionRow, sid)
    assert session is not None
    session.state = TradeSessionState.CANCELLED.value
    session.cancel_reason = TradeCancelReason.CANCELLED_BY_PARTICIPANT.value
    await db_session.flush()
    # Locks órfãos ficaram propositalmente
    assert await db_session.get(TradeActiveLockRow, a.id) is not None
    n = await trade.heal_orphan_locks()
    assert n >= 2
    assert await db_session.get(TradeActiveLockRow, a.id) is None
    assert await db_session.get(TradeActiveLockRow, b.id) is None


@pytest.mark.asyncio
async def test_reservation_on_offer(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "ResA", 8110)
    b = await _character(db_session, "ResB", 8111)
    await _online(redis_client, fake_adapter, a, 8110)
    tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, SWORD_BASE, 1, "res-sword")
    await db_session.commit()
    snap = await _open_trade(trade, a, b)
    snap = await trade.add_item(
        session_id=UUID(snap["sessionId"]),
        character_id=a.id,
        item_id=SWORD,
        quantity=1,
        expected_revision=snap["revision"],
        actor=_actor(),
    )
    qty, reserved = await _qty(db_session, a.id, SWORD)
    assert qty == 1 and reserved == 1
    assert snap["myOffer"][0]["quantity"] == 1


@pytest.mark.asyncio
async def test_reserve_above_available_denied(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "OverA", 8112)
    b = await _character(db_session, "OverB", 8113)
    await _online(redis_client, fake_adapter, a, 8112)
    tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, GOLD_BASE, 2, "over-gold")
    store = AuthoritativeInventoryStore(db_session)
    await store.reserve(a.id, normalize_item_reference(canonical_id=GOLD), 1)
    await db_session.commit()
    snap = await _open_trade(trade, a, b)
    with pytest.raises(InventoryError) as ei:
        await trade.add_item(
            session_id=UUID(snap["sessionId"]),
            character_id=a.id,
            item_id=GOLD,
            quantity=2,
            expected_revision=snap["revision"],
            actor=_actor(),
        )
    assert ei.value.code == INSUFFICIENT_AVAILABLE_QUANTITY


@pytest.mark.asyncio
async def test_item_not_tradeable(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "NtA", 8114)
    b = await _character(db_session, "NtB", 8115)
    await _online(redis_client, fake_adapter, a, 8114)
    tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    catalog = ItemCatalogService(db_session)
    await catalog.upsert_entry(base_id=SWORD_BASE, display_name="Daedric Sword", tradable=False, enabled=True)
    await _grant(tx, a.id, SWORD_BASE, 1, "nt-sword")
    await db_session.commit()
    snap = await _open_trade(trade, a, b)
    with pytest.raises(InventoryError) as ei:
        await trade.add_item(
            session_id=UUID(snap["sessionId"]),
            character_id=a.id,
            item_id=SWORD,
            quantity=1,
            expected_revision=snap["revision"],
            actor=_actor(),
        )
    assert ei.value.code == ITEM_NOT_TRADEABLE


@pytest.mark.asyncio
async def test_item_not_registered(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "UnkA", 8116)
    b = await _character(db_session, "UnkB", 8117)
    _tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    snap = await _open_trade(trade, a, b)
    with pytest.raises(InventoryError) as ei:
        await trade.add_item(
            session_id=UUID(snap["sessionId"]),
            character_id=a.id,
            item_id="Skyrim.esm:00ABCDEF",
            quantity=1,
            expected_revision=snap["revision"],
            actor=_actor(),
        )
    assert ei.value.code == ITEM_NOT_REGISTERED


@pytest.mark.asyncio
async def test_offer_change_invalidates_confirmations(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "RevA", 8118)
    b = await _character(db_session, "RevB", 8119)
    await _online(redis_client, fake_adapter, a, 8118)
    await _online(redis_client, fake_adapter, b, 8119)
    tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, SWORD_BASE, 1, "rev-sword")
    await _grant(tx, b.id, GOLD_BASE, 600, "rev-gold")
    await db_session.commit()
    snap = await _open_trade(trade, a, b)
    sid = UUID(snap["sessionId"])
    snap = await trade.add_item(session_id=sid, character_id=a.id, item_id=SWORD, quantity=1, expected_revision=1, actor=_actor())
    snap = await trade.add_item(session_id=sid, character_id=b.id, item_id=GOLD, quantity=500, expected_revision=snap["revision"], actor=_actor())
    assert snap["revision"] == 3
    snap = await trade.confirm(session_id=sid, character_id=a.id, revision=3, actor=_actor())
    assert snap["myConfirmed"] is True
    snap = await trade.add_item(session_id=sid, character_id=b.id, item_id=GOLD, quantity=100, expected_revision=3, actor=_actor())
    assert snap["revision"] == 4
    assert snap["theirConfirmed"] is False
    assert snap["myConfirmed"] is False


@pytest.mark.asyncio
async def test_remove_item_releases_partial_reservation(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "RmA", 8147)
    b = await _character(db_session, "RmB", 8148)
    await _online(redis_client, fake_adapter, a, 8147)
    tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, GOLD_BASE, 500, "rm-gold")
    await db_session.commit()
    snap = await _open_trade(trade, a, b)
    sid = UUID(snap["sessionId"])
    snap = await trade.add_item(session_id=sid, character_id=a.id, item_id=GOLD, quantity=500, expected_revision=1, actor=_actor())
    snap = await trade.remove_item(
        session_id=sid,
        character_id=a.id,
        item_id=GOLD,
        quantity=200,
        expected_revision=snap["revision"],
        actor=_actor(),
    )
    assert snap["revision"] == 3
    assert snap["myOffer"][0]["quantity"] == 300
    assert (await _qty(db_session, a.id, GOLD)) == (500, 300)


@pytest.mark.asyncio
async def test_stale_revision_denied(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "StaleA", 8120)
    b = await _character(db_session, "StaleB", 8121)
    await _online(redis_client, fake_adapter, a, 8120)
    tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, GOLD_BASE, 10, "stale-gold")
    await db_session.commit()
    snap = await _open_trade(trade, a, b)
    await trade.add_item(
        session_id=UUID(snap["sessionId"]),
        character_id=a.id,
        item_id=GOLD,
        quantity=1,
        expected_revision=1,
        actor=_actor(),
    )
    with pytest.raises(InventoryError) as ei:
        await trade.add_item(
            session_id=UUID(snap["sessionId"]),
            character_id=a.id,
            item_id=GOLD,
            quantity=1,
            expected_revision=1,
            actor=_actor(),
        )
    assert ei.value.code == STALE_TRADE_REVISION


@pytest.mark.asyncio
async def test_cancel_releases_reservations(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "CanA", 8122)
    b = await _character(db_session, "CanB", 8123)
    await _online(redis_client, fake_adapter, a, 8122)
    tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, GOLD_BASE, 5, "can-gold")
    await db_session.commit()
    snap = await _open_trade(trade, a, b)
    sid = UUID(snap["sessionId"])
    await trade.add_item(session_id=sid, character_id=a.id, item_id=GOLD, quantity=5, expected_revision=1, actor=_actor())
    assert (await _qty(db_session, a.id, GOLD)) == (5, 5)
    snap = await trade.cancel(sid, a.id)
    assert snap["state"] == TradeSessionState.CANCELLED.value
    assert (await _qty(db_session, a.id, GOLD)) == (5, 0)
    assert await db_session.get(TradeActiveLockRow, a.id) is None


@pytest.mark.asyncio
async def test_expiration_releases_reservations(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "ExpA", 8124)
    b = await _character(db_session, "ExpB", 8125)
    await _online(redis_client, fake_adapter, a, 8124)
    tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, GOLD_BASE, 5, "exp-gold")
    await db_session.commit()
    snap = await _open_trade(trade, a, b)
    sid = UUID(snap["sessionId"])
    await trade.add_item(session_id=sid, character_id=a.id, item_id=GOLD, quantity=5, expected_revision=1, actor=_actor())
    session = await db_session.get(TradeSessionRow, sid)
    assert session is not None
    session.expires_at = utcnow() - timedelta(seconds=1)
    await db_session.flush()
    n = await trade.expire_stale()
    assert n == 1
    session = await db_session.get(TradeSessionRow, sid)
    assert session is not None
    assert session.state == TradeSessionState.EXPIRED.value
    assert session.cancel_reason == TradeCancelReason.EXPIRED.value
    assert (await _qty(db_session, a.id, GOLD)) == (5, 0)


@pytest.mark.asyncio
async def test_settlement_transfers_atomically(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "SetA", 8126)
    b = await _character(db_session, "SetB", 8127)
    await _online(redis_client, fake_adapter, a, 8126)
    await _online(redis_client, fake_adapter, b, 8127)
    tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, SWORD_BASE, 1, "set-sword")
    await _grant(tx, b.id, GOLD_BASE, 500, "set-gold")
    await db_session.commit()
    snap = await _open_trade(trade, a, b)
    sid = UUID(snap["sessionId"])
    snap = await trade.add_item(session_id=sid, character_id=a.id, item_id=SWORD, quantity=1, expected_revision=1, actor=_actor())
    snap = await trade.add_item(session_id=sid, character_id=b.id, item_id=GOLD, quantity=500, expected_revision=snap["revision"], actor=_actor())
    snap = await _settle_both(trade, db_session, sid=sid, a=a, b=b, revision=snap["revision"])
    assert snap["state"] == TradeSessionState.COMPLETED.value
    assert (await _qty(db_session, a.id, SWORD)) == (0, 0)
    assert (await _qty(db_session, a.id, GOLD)) == (500, 0)
    assert (await _qty(db_session, b.id, GOLD)) == (0, 0)
    assert (await _qty(db_session, b.id, SWORD)) == (1, 0)
    from sqlalchemy import select
    from app.models.inventory import InventoryTransactionTypeDb

    rows = list(
        (
            await db_session.scalars(
                select(InventoryTransactionRow).where(
                    InventoryTransactionRow.transaction_type == InventoryTransactionTypeDb.TRADE
                )
            )
        ).all()
    )
    assert len(rows) == 1
    live_a = await fake_adapter.get_inventory(8126)
    live_b = await fake_adapter.get_inventory(8127)
    assert sum(e.count for e in live_a.entries if e.base_id == GOLD_BASE) == 500
    assert sum(e.count for e in live_b.entries if e.base_id == SWORD_BASE) == 1
    assert snap["projections"][str(a.id)]["success"] is True
    assert snap["projections"][str(b.id)]["success"] is True


@pytest.mark.asyncio
async def test_atomic_failure_rolls_back(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "FailA", 8128)
    b = await _character(db_session, "FailB", 8129)
    await _online(redis_client, fake_adapter, a, 8128)
    await _online(redis_client, fake_adapter, b, 8129)
    tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, SWORD_BASE, 1, "fail-sword")
    await _grant(tx, b.id, GOLD_BASE, 500, "fail-gold")
    await db_session.commit()
    snap = await _open_trade(trade, a, b)
    sid = UUID(snap["sessionId"])
    snap = await trade.add_item(session_id=sid, character_id=a.id, item_id=SWORD, quantity=1, expected_revision=1, actor=_actor())
    snap = await trade.add_item(session_id=sid, character_id=b.id, item_id=GOLD, quantity=500, expected_revision=snap["revision"], actor=_actor())
    await trade.confirm(session_id=sid, character_id=a.id, revision=snap["revision"], actor=_actor())
    await db_session.commit()
    a_id, b_id = a.id, b.id
    trade.fail_after_consume_for_tests = True
    with pytest.raises(InventoryError):
        await trade.confirm(session_id=sid, character_id=b.id, revision=snap["revision"], actor=_actor())
    await db_session.rollback()
    session = await db_session.get(TradeSessionRow, sid)
    assert session is not None
    assert session.state == TradeSessionState.NEGOTIATING.value
    assert (await _qty(db_session, a_id, SWORD)) == (1, 1)
    assert (await _qty(db_session, b_id, GOLD)) == (500, 500)


@pytest.mark.asyncio
async def test_drop_reserved_item_fails(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "DropA", 8130)
    b = await _character(db_session, "DropB", 8131)
    await _online(redis_client, fake_adapter, a, 8130)
    tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, SWORD_BASE, 1, "drop-sword")
    await db_session.commit()
    snap = await _open_trade(trade, a, b)
    await trade.add_item(
        session_id=UUID(snap["sessionId"]),
        character_id=a.id,
        item_id=SWORD,
        quantity=1,
        expected_revision=1,
        actor=_actor(),
    )
    denied = await tx.drop_item(
        character_id=a.id,
        item={"baseId": SWORD_BASE},
        quantity=1,
        actor=_actor(),
        reason="drop reserved",
        idempotency_key="drop-reserved-1",
    )
    assert denied.status == "FAILED"
    assert denied.error_code == INSUFFICIENT_AVAILABLE_QUANTITY
    assert (await _qty(db_session, a.id, SWORD)) == (1, 1)


@pytest.mark.asyncio
async def test_concurrent_reserve_last_unit(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "ConcA", 8132)
    await _online(redis_client, fake_adapter, a, 8132)
    tx, _trade, _sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, GOLD_BASE, 500, "conc-gold")
    await db_session.commit()
    store = AuthoritativeInventoryStore(db_session)
    ref = normalize_item_reference(canonical_id=GOLD)
    await store.reserve(a.id, ref, 500)
    with pytest.raises(InventoryError) as ei:
        await store.reserve(a.id, ref, 500)
    assert ei.value.code == INSUFFICIENT_AVAILABLE_QUANTITY
    qty, reserved = await _qty(db_session, a.id, GOLD)
    assert qty == 500
    assert reserved == 500
    assert reserved <= qty


@pytest.mark.asyncio
async def test_duplicate_confirm_and_settlement(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "DupA", 8133)
    b = await _character(db_session, "DupB", 8134)
    await _online(redis_client, fake_adapter, a, 8133)
    await _online(redis_client, fake_adapter, b, 8134)
    tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, SWORD_BASE, 1, "dup-sword")
    await _grant(tx, b.id, GOLD_BASE, 500, "dup-gold")
    await db_session.commit()
    snap = await _open_trade(trade, a, b)
    sid = UUID(snap["sessionId"])
    snap = await trade.add_item(session_id=sid, character_id=a.id, item_id=SWORD, quantity=1, expected_revision=1, actor=_actor())
    snap = await trade.add_item(session_id=sid, character_id=b.id, item_id=GOLD, quantity=500, expected_revision=snap["revision"], actor=_actor())
    rev = snap["revision"]
    snap = await _settle_both(trade, db_session, sid=sid, a=a, b=b, revision=rev)
    assert snap["state"] == TradeSessionState.COMPLETED.value
    again = await trade.confirm(session_id=sid, character_id=b.id, revision=rev, actor=_actor())
    assert again["state"] == TradeSessionState.COMPLETED.value
    from sqlalchemy import select
    from app.models.inventory import InventoryTransactionTypeDb

    rows = list((await db_session.scalars(select(InventoryTransactionRow))).all())
    trade_txs = [r for r in rows if r.transaction_type == InventoryTransactionTypeDb.TRADE]
    assert len(trade_txs) == 1
    assert (await _qty(db_session, a.id, GOLD)) == (500, 0)
    assert (await _qty(db_session, b.id, SWORD)) == (1, 0)


@pytest.mark.asyncio
async def test_projection_failure_keeps_completed(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "ProjA", 8135)
    b = await _character(db_session, "ProjB", 8136)
    await _online(redis_client, fake_adapter, a, 8135)
    await _online(redis_client, fake_adapter, b, 8136)
    tx, trade, sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, SWORD_BASE, 1, "proj-sword")
    await _grant(tx, b.id, GOLD_BASE, 500, "proj-gold")
    await db_session.commit()
    fake_adapter.simulate_timeout_after_write_for(8136)
    snap = await _open_trade(trade, a, b)
    sid = UUID(snap["sessionId"])
    snap = await trade.add_item(session_id=sid, character_id=a.id, item_id=SWORD, quantity=1, expected_revision=1, actor=_actor())
    snap = await trade.add_item(session_id=sid, character_id=b.id, item_id=GOLD, quantity=500, expected_revision=snap["revision"], actor=_actor())
    snap = await _settle_both(trade, db_session, sid=sid, a=a, b=b, revision=snap["revision"])
    assert snap["state"] == TradeSessionState.COMPLETED.value
    assert (await _qty(db_session, a.id, GOLD)) == (500, 0)
    assert (await _qty(db_session, b.id, SWORD)) == (1, 0)
    from sqlalchemy import select

    recon = list(
        (await db_session.scalars(select(InventoryReconciliationRow).where(InventoryReconciliationRow.character_id == b.id))).all()
    )
    assert recon
    assert recon[0].status == "REQUIRES_RECONCILIATION"
    projections = snap.get("projections") or {}
    assert projections.get(str(b.id), {}).get("requiresReconciliation") is True
    live_a = await fake_adapter.get_inventory(8135)
    assert sum(e.count for e in live_a.entries if e.base_id == GOLD_BASE) == 500
    retry = await sync.sync_character_inventory(b.id, metadata={"source": "retry"})
    assert retry.success is True
    live_b = await fake_adapter.get_inventory(8136)
    assert sum(e.count for e in live_b.entries if e.base_id == SWORD_BASE) == 1


@pytest.mark.asyncio
async def test_disconnect_negotiating_cancels(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "DiscA", 8137)
    b = await _character(db_session, "DiscB", 8138)
    await _online(redis_client, fake_adapter, a, 8137)
    tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, GOLD_BASE, 5, "disc-gold")
    await db_session.commit()
    snap = await _open_trade(trade, a, b)
    sid = UUID(snap["sessionId"])
    await trade.add_item(session_id=sid, character_id=a.id, item_id=GOLD, quantity=5, expected_revision=1, actor=_actor())
    out = await trade.on_disconnect(a.id)
    assert out is not None
    assert out["state"] == TradeSessionState.CANCELLED.value
    assert out["cancelReason"] == TradeCancelReason.DISCONNECT.value
    assert (await _qty(db_session, a.id, GOLD)) == (5, 0)


@pytest.mark.asyncio
async def test_disconnect_after_commit_keeps_completed(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "OffA", 8139)
    b = await _character(db_session, "OffB", 8140)
    await _online(redis_client, fake_adapter, a, 8139)
    await _online(redis_client, fake_adapter, b, 8140)
    tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, SWORD_BASE, 1, "off-sword")
    await _grant(tx, b.id, GOLD_BASE, 500, "off-gold")
    await db_session.commit()
    snap = await _open_trade(trade, a, b)
    sid = UUID(snap["sessionId"])
    snap = await trade.add_item(session_id=sid, character_id=a.id, item_id=SWORD, quantity=1, expected_revision=1, actor=_actor())
    snap = await trade.add_item(session_id=sid, character_id=b.id, item_id=GOLD, quantity=500, expected_revision=snap["revision"], actor=_actor())
    snap = await _settle_both(trade, db_session, sid=sid, a=a, b=b, revision=snap["revision"])
    out = await trade.on_disconnect(b.id)
    assert out is None
    restored = await trade.snapshot(sid, b.id)
    assert restored["state"] == TradeSessionState.COMPLETED.value
    assert (await _qty(db_session, a.id, GOLD)) == (500, 0)
    assert (await _qty(db_session, b.id, SWORD)) == (1, 0)


@pytest.mark.asyncio
async def test_backend_restart_persists_session(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "RstA", 8141)
    b = await _character(db_session, "RstB", 8142)
    await _online(redis_client, fake_adapter, a, 8141)
    tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, GOLD_BASE, 3, "rst-gold")
    await db_session.commit()
    snap = await _open_trade(trade, a, b)
    sid = UUID(snap["sessionId"])
    await trade.add_item(session_id=sid, character_id=a.id, item_id=GOLD, quantity=3, expected_revision=1, actor=_actor())
    await db_session.commit()
    tx2, trade2, _sync2 = _services(db_session, redis_client, fake_adapter)
    restored = await trade2.snapshot(sid, a.id)
    assert restored["state"] == TradeSessionState.NEGOTIATING.value
    assert restored["revision"] == 2
    assert (await _qty(db_session, a.id, GOLD)) == (3, 3)


@pytest.mark.asyncio
async def test_invariants_quantity_and_reservation(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "InvA", 8143)
    b = await _character(db_session, "InvB", 8144)
    await _online(redis_client, fake_adapter, a, 8143)
    tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, GOLD_BASE, 10, "inv-gold")
    await db_session.commit()
    snap = await _open_trade(trade, a, b)
    sid = UUID(snap["sessionId"])
    await trade.add_item(session_id=sid, character_id=a.id, item_id=GOLD, quantity=4, expected_revision=1, actor=_actor())
    from sqlalchemy import select
    from app.models.trade import TradeOfferItemRow

    rows = list((await db_session.scalars(select(CharacterInventoryEntry).where(CharacterInventoryEntry.character_id == a.id))).all())
    for row in rows:
        assert int(row.quantity) >= 0
        assert int(row.reserved_quantity or 0) >= 0
        assert int(row.reserved_quantity or 0) <= int(row.quantity)
    offers = list((await db_session.scalars(select(TradeOfferItemRow).where(TradeOfferItemRow.session_id == sid))).all())
    assert offers
    for offer in offers:
        assert int(offer.quantity) > 0


@pytest.mark.asyncio
async def test_http_create_self_denied(client: AsyncClient):
    reg = await client.post(
        "/api/v1/auth/register",
        json={"username": "http_trade_a", "email": "http_trade_a@example.com", "password": "senha-segura-10"},
    )
    assert reg.status_code == 201, reg.text
    login = await client.post("/api/v1/auth/login", json={"login": "http_trade_a", "password": "senha-segura-10"})
    token = login.json()["accessToken"]
    headers = {"Authorization": f"Bearer {token}"}
    created = await client.post("/api/v1/characters", headers=headers, json={"name": "HttpTradeA", "slotNumber": 1})
    assert created.status_code == 201, created.text
    cid = created.json()["id"]
    denied = await client.post(
        f"/api/v1/characters/{cid}/trades",
        headers=headers,
        json={"targetCharacterId": cid},
    )
    assert denied.status_code == 400
    assert denied.json()["error"]["code"] == TRADE_SELF_DENIED


@pytest.mark.asyncio
async def test_stale_confirm_revision(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "ScA", 8145)
    b = await _character(db_session, "ScB", 8146)
    await _online(redis_client, fake_adapter, a, 8145)
    tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, GOLD_BASE, 2, "sc-gold")
    await db_session.commit()
    snap = await _open_trade(trade, a, b)
    sid = UUID(snap["sessionId"])
    await trade.add_item(session_id=sid, character_id=a.id, item_id=GOLD, quantity=1, expected_revision=1, actor=_actor())
    with pytest.raises(InventoryError) as ei:
        await trade.confirm(session_id=sid, character_id=a.id, revision=1, actor=_actor())
    assert ei.value.code == STALE_TRADE_REVISION


@pytest.mark.asyncio
async def test_snapshot_includes_presentation_fields(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "UiA", 8150)
    b = await _character(db_session, "UiB", 8151)
    await _online(redis_client, fake_adapter, a, 8150)
    tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, SWORD_BASE, 1, "ui-sword")
    await db_session.commit()
    snap = await _open_trade(trade, a, b)
    snap = await trade.add_item(
        session_id=UUID(snap["sessionId"]),
        character_id=a.id,
        item_id=SWORD,
        quantity=1,
        expected_revision=snap["revision"],
        actor=_actor(),
    )
    assert snap["me"]["name"] == "UiA"
    assert snap["otherPlayer"]["name"] == "UiB"
    assert snap["goldItemId"] == GOLD
    assert snap["myOffer"][0]["displayName"]
    sword = next(i for i in snap["myInventory"] if i["itemId"] == SWORD)
    assert sword["quantity"] == 1
    assert sword["reservedQuantity"] == 1
    assert sword["availableQuantity"] == 0
    assert "theirInventory" not in snap


@pytest.mark.asyncio
async def test_sync_maps_character_id_to_different_profile_id(db_session: AsyncSession, redis_client, fake_adapter):
    """character_id (UUID) != profile_id (int) — sync deve atualizar o MpActor do profile correto."""
    character_profile_id = 7
    a = await _character(db_session, "MapA", character_profile_id)
    b = await _character(db_session, "MapB", 8)
    # Character UUID != 7; profileId == 7
    assert str(a.id) != "7"
    await _online(redis_client, fake_adapter, a, character_profile_id)
    await _online(redis_client, fake_adapter, b, 8)
    tx, trade, sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, SWORD_BASE, 1, "map-sword")
    await _grant(tx, b.id, GOLD_BASE, 1000, "map-gold")
    await db_session.commit()
    # Runtime previamente divergente (após grant) — replace deve corrigir
    fake_adapter.seed(character_profile_id, [{"baseId": SWORD_BASE, "count": 2}], online=True)
    fake_adapter.seed(8, [{"baseId": GOLD_BASE, "count": 1000}], online=True)
    # Sem presença Redis — sync não deve depender dela
    await redis_client.delete(f"presence:character:{a.id}")
    await redis_client.delete(f"presence:character:{b.id}")
    snap = await _open_trade(trade, a, b)
    sid = UUID(snap["sessionId"])
    snap = await trade.add_item(session_id=sid, character_id=a.id, item_id=SWORD, quantity=1, expected_revision=1, actor=_actor())
    snap = await trade.add_item(session_id=sid, character_id=b.id, item_id=GOLD, quantity=500, expected_revision=snap["revision"], actor=_actor())
    snap = await _settle_both(trade, db_session, sid=sid, a=a, b=b, revision=snap["revision"])
    assert snap["state"] == TradeSessionState.COMPLETED.value
    assert snap["projections"][str(a.id)]["profileId"] == character_profile_id
    assert snap["projections"][str(b.id)]["profileId"] == 8
    live_a = await fake_adapter.get_inventory(character_profile_id)
    live_b = await fake_adapter.get_inventory(8)
    assert sum(e.count for e in live_a.entries if e.base_id == SWORD_BASE) == 0
    assert sum(e.count for e in live_a.entries if e.base_id == GOLD_BASE) == 500
    assert sum(e.count for e in live_b.entries if e.base_id == GOLD_BASE) == 500
    assert sum(e.count for e in live_b.entries if e.base_id == SWORD_BASE) == 1


@pytest.mark.asyncio
async def test_gold_trade_syncs_runtime_exactly(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "GoldA", 8201)
    b = await _character(db_session, "GoldB", 8202)
    await _online(redis_client, fake_adapter, a, 8201)
    await _online(redis_client, fake_adapter, b, 8202)
    tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, GOLD_BASE, 100, "g-a")
    await _grant(tx, b.id, GOLD_BASE, 1000, "g-b")
    await db_session.commit()
    snap = await _open_trade(trade, a, b)
    sid = UUID(snap["sessionId"])
    snap = await trade.add_item(session_id=sid, character_id=b.id, item_id=GOLD, quantity=500, expected_revision=1, actor=_actor())
    snap = await _settle_both(trade, db_session, sid=sid, a=a, b=b, revision=snap["revision"])
    assert (await _qty(db_session, a.id, GOLD)) == (600, 0)
    assert (await _qty(db_session, b.id, GOLD)) == (500, 0)
    live_a = await fake_adapter.get_inventory(8201)
    live_b = await fake_adapter.get_inventory(8202)
    assert sum(e.count for e in live_a.entries if e.base_id == GOLD_BASE) == 600
    assert sum(e.count for e in live_b.entries if e.base_id == GOLD_BASE) == 500


@pytest.mark.asyncio
async def test_replace_clears_divergent_runtime_before_trade(db_session: AsyncSession, redis_client, fake_adapter):
    """Runtime A=Sword x2 enquanto DB=Sword x1 → após settle, runtime == DB (replace, não delta)."""
    a = await _character(db_session, "DivA", 8210)
    b = await _character(db_session, "DivB", 8211)
    await _online(redis_client, fake_adapter, a, 8210)
    await _online(redis_client, fake_adapter, b, 8211)
    tx, trade, _sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, SWORD_BASE, 1, "div-sword")
    await _grant(tx, b.id, GOLD_BASE, 500, "div-gold")
    await db_session.commit()
    fake_adapter.seed(8210, [{"baseId": SWORD_BASE, "count": 2}], online=True)
    fake_adapter.seed(8211, [{"baseId": GOLD_BASE, "count": 500}], online=True)
    snap = await _open_trade(trade, a, b)
    sid = UUID(snap["sessionId"])
    snap = await trade.add_item(session_id=sid, character_id=a.id, item_id=SWORD, quantity=1, expected_revision=1, actor=_actor())
    snap = await trade.add_item(session_id=sid, character_id=b.id, item_id=GOLD, quantity=500, expected_revision=snap["revision"], actor=_actor())
    await _settle_both(trade, db_session, sid=sid, a=a, b=b, revision=snap["revision"])
    live_a = await fake_adapter.get_inventory(8210)
    assert sum(e.count for e in live_a.entries if e.base_id == SWORD_BASE) == 0
    assert sum(e.count for e in live_a.entries if e.base_id == GOLD_BASE) == 500


@pytest.mark.asyncio
async def test_offline_b_marks_reconciliation_and_ready_recovers(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "ObA", 8220)
    b = await _character(db_session, "ObB", 8221)
    await _online(redis_client, fake_adapter, a, 8220)
    await _online(redis_client, fake_adapter, b, 8221)
    tx, trade, sync = _services(db_session, redis_client, fake_adapter)
    await _grant(tx, a.id, SWORD_BASE, 1, "ob-sword")
    await _grant(tx, b.id, GOLD_BASE, 500, "ob-gold")
    await db_session.commit()
    snap = await _open_trade(trade, a, b)
    sid = UUID(snap["sessionId"])
    snap = await trade.add_item(session_id=sid, character_id=a.id, item_id=SWORD, quantity=1, expected_revision=1, actor=_actor())
    snap = await trade.add_item(session_id=sid, character_id=b.id, item_id=GOLD, quantity=500, expected_revision=snap["revision"], actor=_actor())
    # B fica offline após ofertas (antes do sync)
    fake_adapter.set_online(8221, False)
    await redis_client.delete(f"presence:character:{b.id}")
    snap = await _settle_both(trade, db_session, sid=sid, a=a, b=b, revision=snap["revision"])
    assert snap["state"] == TradeSessionState.COMPLETED.value
    assert (await _qty(db_session, b.id, SWORD)) == (1, 0)
    assert snap["projections"][str(b.id)].get("requiresReconciliation") is True
    assert snap["projections"][str(b.id)].get("offline") is True
    # character-ready path: B volta online e sync recupera
    fake_adapter.set_online(8221, True)
    fake_adapter.seed(8221, [], online=True)
    result = await sync.sync_character_inventory(b.id, metadata={"source": "character-ready"})
    assert result.success is True
    assert result.requires_reconciliation is False
    live_b = await fake_adapter.get_inventory(8221)
    assert sum(e.count for e in live_b.entries if e.base_id == SWORD_BASE) == 1
    assert sum(e.count for e in live_b.entries if e.base_id == GOLD_BASE) == 0
