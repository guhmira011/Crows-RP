"""Inventário autoritativo — catálogo, transações, container take, reconciliação."""

from __future__ import annotations

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.inventory.fake import FakeGameInventoryAdapter
from app.api.dependencies import set_inventory_adapter_override
from app.core.ids import new_uuid7
from app.domain.inventory.enums import CreatedByType
from app.domain.inventory.errors import (
    INSUFFICIENT_QUANTITY,
    INSUFFICIENT_SOURCE_QUANTITY,
    ITEM_DISABLED,
    ITEM_NOT_REGISTERED,
    STALE_GENERATION,
    InventoryError,
)
from app.domain.inventory.item_matching import canonical_item_id, normalize_item_id, normalize_item_reference
from app.domain.inventory.types import GameInventoryEntry
from app.models import Account, Character, EngineProfile
from app.models.inventory import InventoryTransactionRow
from app.services.inventory.catalog import ItemCatalogService
from app.services.inventory.reconciliation import InventoryReconciliationService
from app.services.inventory.store import AuthoritativeInventoryStore
from app.services.inventory.transactions import InventoryOperationActor, InventoryTransactionService


@pytest.fixture
def fake_adapter():
    adapter = FakeGameInventoryAdapter()
    set_inventory_adapter_override(adapter)
    yield adapter
    set_inventory_adapter_override(None)


def _actor() -> InventoryOperationActor:
    return InventoryOperationActor(created_by_type=CreatedByType.SYSTEM, created_by_id="sys")


async def _character(db: AsyncSession, name: str, profile_id: int) -> Character:
    from app.models import AccountStatus, CharacterStatus
    from app.security.password import PasswordService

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


def test_canonical_item_id_stable():
    assert normalize_item_id(base_id=15, plugin_name="Skyrim.esm") == "Skyrim.esm:0000000F"
    assert canonical_item_id("Skyrim.esm", 0x000139B9) == "Skyrim.esm:000139B9"
    ref = normalize_item_reference(form_desc="f:Skyrim.esm")
    assert ref.base_id == 15
    assert ref.canonical_id == "Skyrim.esm:0000000F"


@pytest.mark.asyncio
async def test_catalog_registered_allowed():
    svc = ItemCatalogService()
    item = await svc.validate_item_definition(normalize_item_reference(base_id=15))
    assert item.display_name == "Gold"
    assert item.enabled is True


@pytest.mark.asyncio
async def test_catalog_unknown_denied():
    svc = ItemCatalogService()
    with pytest.raises(InventoryError) as ei:
        await svc.validate_item_definition(normalize_item_reference(base_id=0xABCDEF))
    assert ei.value.code == ITEM_NOT_REGISTERED


@pytest.mark.asyncio
async def test_catalog_disabled_denied(db_session: AsyncSession):
    svc = ItemCatalogService(db_session)
    await svc.upsert_entry(
        base_id=15,
        display_name="Gold",
        plugin_name="Skyrim.esm",
        enabled=False,
    )
    await db_session.flush()
    with pytest.raises(InventoryError) as ei:
        await svc.validate_item_definition(normalize_item_reference(base_id=15, plugin_name="Skyrim.esm"))
    assert ei.value.code == ITEM_DISABLED


@pytest.mark.asyncio
async def test_grant_valid_success(db_session: AsyncSession, redis_client, fake_adapter):
    character = await _character(db_session, "GrantHero", 7001)
    await redis_client.set(f"presence:character:{character.id}", "1")
    fake_adapter.seed(7001, [], online=True)
    svc = InventoryTransactionService(db_session, redis_client, fake_adapter)
    result = await svc.grant_item(
        character_id=character.id,
        item={"baseId": 15},
        quantity=10,
        actor=_actor(),
        reason="admin grant gold",
        idempotency_key="grant-gold-1",
    )
    assert result.status == "APPLIED"
    store = AuthoritativeInventoryStore(db_session)
    entries = await store.list_entries(character.id)
    assert len(entries) == 1
    assert entries[0].quantity == 10
    live = await fake_adapter.get_inventory(7001)
    assert sum(e.count for e in live.entries if e.base_id == 15) == 10


@pytest.mark.asyncio
async def test_grant_unknown_denied(db_session: AsyncSession, redis_client, fake_adapter):
    character = await _character(db_session, "UnkHero", 7002)
    svc = InventoryTransactionService(db_session, redis_client, fake_adapter)
    with pytest.raises(ValueError) as ei:
        await svc.grant_item(
            character_id=character.id,
            item={"baseId": 0xABCDEF},
            quantity=1,
            actor=_actor(),
            reason="should fail",
            idempotency_key="grant-unknown-1",
        )
    assert str(ei.value) == ITEM_NOT_REGISTERED
    store = AuthoritativeInventoryStore(db_session)
    assert await store.list_entries(character.id) == []


@pytest.mark.asyncio
async def test_remove_quantity_and_insufficient(db_session: AsyncSession, redis_client, fake_adapter):
    character = await _character(db_session, "RemHero", 7003)
    await redis_client.set(f"presence:character:{character.id}", "1")
    fake_adapter.seed(7003, [], online=True)
    svc = InventoryTransactionService(db_session, redis_client, fake_adapter)
    await svc.grant_item(
        character_id=character.id,
        item={"baseId": 15},
        quantity=5,
        actor=_actor(),
        reason="seed",
        idempotency_key="rem-seed",
    )
    ok = await svc.remove_item(
        character_id=character.id,
        item={"baseId": 15},
        quantity=3,
        actor=_actor(),
        reason="remove some",
        idempotency_key="rem-ok",
    )
    assert ok.status == "APPLIED"
    assert ok.current_quantity == 2
    denied = await svc.remove_item(
        character_id=character.id,
        item={"baseId": 15},
        quantity=9,
        actor=_actor(),
        reason="too much",
        idempotency_key="rem-fail",
    )
    assert denied.status == "FAILED"
    assert denied.error_code == INSUFFICIENT_QUANTITY
    store = AuthoritativeInventoryStore(db_session)
    assert (await store.list_entries(character.id))[0].quantity == 2


@pytest.mark.asyncio
async def test_container_take_active_denied(db_session: AsyncSession, redis_client, fake_adapter):
    character = await _character(db_session, "ActHero", 7005)
    svc = InventoryTransactionService(db_session, redis_client, fake_adapter)
    with pytest.raises(InventoryError) as ei:
        await svc.take_from_container(
            character_id=character.id,
            item={"baseId": 15},
            quantity=1,
            actor=_actor(),
            reason="active deny",
            idempotency_key="take-active-2",
            dungeon_id="d1",
            generation=1,
            container_id=1,
            dungeon_state="ACTIVE",
        )
    assert ei.value.code == "DUNGEON_NOT_CLEARED"


@pytest.mark.asyncio
async def test_container_take_success_and_denies(db_session: AsyncSession, redis_client, fake_adapter):
    character = await _character(db_session, "LootHero", 7006)
    await redis_client.set(f"presence:character:{character.id}", "1")
    fake_adapter.seed(7006, [], online=True)
    svc = InventoryTransactionService(db_session, redis_client, fake_adapter)
    actor = _actor()
    await svc.register_dungeon_rewards(
        dungeon_id="auto_swindlersden01",
        generation=10,
        loot_seed=42,
        containers=[{"containerId": 12345, "items": [{"baseId": 15, "count": 1}]}],
        actor=actor,
        idempotency_key="reward-10",
    )
    ok = await svc.take_from_container(
        character_id=character.id,
        item={"baseId": 15},
        quantity=1,
        actor=actor,
        reason="take gold",
        idempotency_key="take-ok",
        dungeon_id="auto_swindlersden01",
        generation=10,
        container_id=12345,
        dungeon_state="CLEARED",
    )
    assert ok.status in {"APPLIED", "REQUIRES_RECONCILIATION"}
    store = AuthoritativeInventoryStore(db_session)
    assert (await store.list_entries(character.id))[0].quantity == 1

    missing = await svc.take_from_container(
        character_id=character.id,
        item={"baseId": 77495},
        quantity=1,
        actor=actor,
        reason="missing sword",
        idempotency_key="take-missing",
        dungeon_id="auto_swindlersden01",
        generation=10,
        container_id=12345,
        dungeon_state="CLEARED",
    )
    assert missing.status == "FAILED"
    assert missing.error_code in {INSUFFICIENT_SOURCE_QUANTITY, "CONTAINER_NOT_FOUND"}

    too_many = await svc.take_from_container(
        character_id=character.id,
        item={"baseId": 15},
        quantity=5,
        actor=actor,
        reason="too many",
        idempotency_key="take-many",
        dungeon_id="auto_swindlersden01",
        generation=10,
        container_id=12345,
        dungeon_state="CLEARED",
    )
    assert too_many.status == "FAILED"

    wrong = await svc.take_from_container(
        character_id=character.id,
        item={"baseId": 15},
        quantity=1,
        actor=actor,
        reason="wrong container",
        idempotency_key="take-wrong-c",
        dungeon_id="auto_swindlersden01",
        generation=10,
        container_id=99999,
        dungeon_state="CLEARED",
    )
    assert wrong.status == "FAILED"

    stale = await svc.take_from_container(
        character_id=character.id,
        item={"baseId": 15},
        quantity=1,
        actor=actor,
        reason="stale gen",
        idempotency_key="take-stale",
        dungeon_id="auto_swindlersden01",
        generation=9,
        container_id=12345,
        dungeon_state="CLEARED",
    )
    assert stale.status == "FAILED"
    assert stale.error_code == STALE_GENERATION

    await svc.register_dungeon_rewards(
        dungeon_id="auto_swindlersden01",
        generation=11,
        loot_seed=99,
        containers=[{"containerId": 12345, "items": [{"baseId": 15, "count": 1}]}],
        actor=actor,
        idempotency_key="reward-11",
    )
    late = await svc.take_from_container(
        character_id=character.id,
        item={"baseId": 15},
        quantity=1,
        actor=actor,
        reason="late gen 10",
        idempotency_key="take-late",
        dungeon_id="auto_swindlersden01",
        generation=10,
        container_id=12345,
        dungeon_state="CLEARED",
    )
    assert late.status == "FAILED"
    assert late.error_code == STALE_GENERATION


@pytest.mark.asyncio
async def test_container_take_concurrency(db_session: AsyncSession, redis_client, fake_adapter):
    a = await _character(db_session, "ConcA", 7007)
    b = await _character(db_session, "ConcB", 7008)
    svc = InventoryTransactionService(db_session, redis_client, fake_adapter)
    actor = _actor()
    await svc.register_dungeon_rewards(
        dungeon_id="dconc",
        generation=1,
        loot_seed=1,
        containers=[{"containerId": 1, "items": [{"baseId": 15, "count": 1}]}],
        actor=actor,
        idempotency_key="conc-reward",
    )
    r1 = await svc.take_from_container(
        character_id=a.id,
        item={"baseId": 15},
        quantity=1,
        actor=actor,
        reason="A take",
        idempotency_key="conc-a",
        dungeon_id="dconc",
        generation=1,
        container_id=1,
        dungeon_state="CLEARED",
    )
    r2 = await svc.take_from_container(
        character_id=b.id,
        item={"baseId": 15},
        quantity=1,
        actor=actor,
        reason="B take",
        idempotency_key="conc-b",
        dungeon_id="dconc",
        generation=1,
        container_id=1,
        dungeon_state="CLEARED",
    )
    statuses = {r1.status, r2.status}
    assert "APPLIED" in statuses or "REQUIRES_RECONCILIATION" in statuses
    assert "FAILED" in statuses
    store = AuthoritativeInventoryStore(db_session)
    qa = sum(e.quantity for e in await store.list_entries(a.id))
    qb = sum(e.quantity for e in await store.list_entries(b.id))
    assert qa + qb == 1


@pytest.mark.asyncio
async def test_idempotency_single_mutation(db_session: AsyncSession, redis_client, fake_adapter):
    character = await _character(db_session, "IdemHero", 7009)
    svc = InventoryTransactionService(db_session, redis_client, fake_adapter)
    r1 = await svc.grant_item(
        character_id=character.id,
        item={"baseId": 15},
        quantity=4,
        actor=_actor(),
        reason="idem",
        idempotency_key="same-key-once",
    )
    r2 = await svc.grant_item(
        character_id=character.id,
        item={"baseId": 15},
        quantity=4,
        actor=_actor(),
        reason="idem",
        idempotency_key="same-key-once",
    )
    assert r1.status == "APPLIED"
    assert r2.idempotent_replay is True
    store = AuthoritativeInventoryStore(db_session)
    assert (await store.list_entries(character.id))[0].quantity == 4


@pytest.mark.asyncio
async def test_reconciliation_backend_wins(db_session: AsyncSession, redis_client, fake_adapter):
    character = await _character(db_session, "RecHero", 7010)
    await redis_client.set(f"presence:character:{character.id}", "1")
    fake_adapter.seed(7010, [], online=True)
    svc = InventoryTransactionService(db_session, redis_client, fake_adapter)
    await svc.grant_item(
        character_id=character.id,
        item={"baseId": 77495},
        quantity=1,
        actor=_actor(),
        reason="sword",
        idempotency_key="rec-grant",
    )
    fake_adapter.seed(7010, [GameInventoryEntry(base_id=77495, count=2)], online=True)
    recon = InventoryReconciliationService(db_session, redis_client, fake_adapter)
    report = await recon.reconcile_inventory(character.id, actor=_actor())
    live = await fake_adapter.get_inventory(7010)
    assert sum(e.count for e in live.entries if e.base_id == 77495) == 1
    store = AuthoritativeInventoryStore(db_session)
    assert (await store.list_entries(character.id))[0].quantity == 1
    assert report.status in {"RESOLVED", "REQUIRES_RECONCILIATION"}


@pytest.mark.asyncio
async def test_unknown_runtime_item_stripped(db_session: AsyncSession, redis_client, fake_adapter):
    character = await _character(db_session, "UnkRt", 7011)
    await redis_client.set(f"presence:character:{character.id}", "1")
    fake_adapter.seed(7011, [GameInventoryEntry(base_id=0xABCDEF, count=1)], online=True)
    recon = InventoryReconciliationService(db_session, redis_client, fake_adapter)
    await recon.reconcile_inventory(character.id, actor=_actor())
    live = await fake_adapter.get_inventory(7011)
    assert all(e.base_id != 0xABCDEF for e in live.entries)
    store = AuthoritativeInventoryStore(db_session)
    assert await store.list_entries(character.id) == []


@pytest.mark.asyncio
async def test_runtime_sync_failure_keeps_db(db_session: AsyncSession, redis_client, fake_adapter):
    character = await _character(db_session, "FailRt", 7012)
    await redis_client.set(f"presence:character:{character.id}", "1")
    fake_adapter.seed(7012, [], online=True)
    fake_adapter.simulate_timeout_after_write()
    svc = InventoryTransactionService(db_session, redis_client, fake_adapter)
    result = await svc.grant_item(
        character_id=character.id,
        item={"baseId": 15},
        quantity=1,
        actor=_actor(),
        reason="timeout after db",
        idempotency_key="timeout-db-1",
    )
    assert result.status == "REQUIRES_RECONCILIATION"
    store = AuthoritativeInventoryStore(db_session)
    assert (await store.list_entries(character.id))[0].quantity == 1
    tx = await db_session.get(InventoryTransactionRow, result.transaction_id)
    assert tx is not None
    assert tx.status.value == "REQUIRES_RECONCILIATION"


@pytest.mark.asyncio
async def test_offline_grant_persists_without_actor(db_session: AsyncSession, redis_client, fake_adapter):
    character = await _character(db_session, "OffGrant", 7013)
    fake_adapter.set_online(7013, False)
    svc = InventoryTransactionService(db_session, redis_client, fake_adapter)
    result = await svc.grant_item(
        character_id=character.id,
        item={"baseId": 15},
        quantity=7,
        actor=_actor(),
        reason="offline grant",
        idempotency_key="off-grant-1",
    )
    assert result.status == "APPLIED"
    assert result.character_online is False
    store = AuthoritativeInventoryStore(db_session)
    assert (await store.list_entries(character.id))[0].quantity == 7
