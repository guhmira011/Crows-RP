"""Testes Fase 3 — busca, histórico, reconciliação."""

from __future__ import annotations

from uuid import UUID

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.inventory.fake import FakeGameInventoryAdapter
from app.api.dependencies import set_inventory_adapter_override
from app.core.ids import new_uuid7
from app.domain.inventory.enums import CreatedByType
from app.domain.inventory.types import GameInventoryEntry
from app.domain.permissions import RoleCodes
from app.models import Account, AccountRole, EngineProfile, Role
from app.services.inventory.reconciliation import (
    InventoryReconciliationService,
    ReconciliationResolution,
    aggregate_quantities,
    inventory_canonical_hash,
)
from app.services.inventory.transactions import InventoryOperationActor, InventoryTransactionService


async def _register_login(client: AsyncClient, username: str, email: str, password: str = "senha-segura-10"):
    r = await client.post("/api/v1/auth/register", json={"username": username, "email": email, "password": password})
    assert r.status_code == 201, r.text
    login = await client.post("/api/v1/auth/login", json={"login": username, "password": password})
    assert login.status_code == 200, login.text
    return login.json()


async def _promote(db: AsyncSession, username: str, role_code: str) -> Account:
    from app.core.security_utils import utcnow

    account = await db.scalar(select(Account).where(Account.username == username))
    role = await db.scalar(select(Role).where(Role.code == role_code))
    assert account and role
    db.add(
        AccountRole(
            id=new_uuid7(),
            account_id=account.id,
            role_id=role.id,
            reason="test",
            created_at=utcnow(),
        )
    )
    await db.commit()
    return account


async def _invalidate(db: AsyncSession, redis_client, username: str) -> None:
    from app.core.config import get_settings
    from app.services.authorization import AuthorizationService

    admin = await db.scalar(select(Account).where(Account.username == username))
    assert admin
    await AuthorizationService(db, redis_client, get_settings()).invalidate_cache(admin.id)


async def _ensure_profile(db: AsyncSession, character_id: UUID) -> int:
    existing = await db.scalar(select(EngineProfile).where(EngineProfile.character_id == character_id))
    if existing:
        return int(existing.profile_id)
    profile = EngineProfile(character_id=character_id, server_id="skyrp-local-1")
    db.add(profile)
    await db.commit()
    await db.refresh(profile)
    return int(profile.profile_id)


@pytest.fixture
def fake_adapter():
    adapter = FakeGameInventoryAdapter()
    set_inventory_adapter_override(adapter)
    yield adapter
    set_inventory_adapter_override(None)


def test_aggregate_order_independent():
    a = aggregate_quantities([{"baseId": 15, "count": 1}, {"baseId": 15, "count": 2}])
    b = aggregate_quantities([{"baseId": 15, "count": 2}, {"baseId": 15, "count": 1}])
    assert a[15]["quantity"] == b[15]["quantity"] == 3
    assert inventory_canonical_hash(a) == inventory_canonical_hash(b)


@pytest.mark.asyncio
async def test_search_characters(client: AsyncClient, db_session: AsyncSession, redis_client):
    user_tok = await _register_login(client, "s3_player", "s3_player@example.com")
    ch = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
        json={"name": "SearchHero", "slotNumber": 1},
    )
    character_id = UUID(ch.json()["id"])
    await _ensure_profile(db_session, character_id)

    admin_tok = await _register_login(client, "s3_admin", "s3_admin@example.com")
    await _promote(db_session, "s3_admin", RoleCodes.ADMIN)
    await _invalidate(db_session, redis_client, "s3_admin")

    r = await client.get(
        "/api/v1/admin/characters/search?q=SearchHero",
        headers={"Authorization": f"Bearer {admin_tok['accessToken']}"},
    )
    assert r.status_code == 200, r.text
    items = r.json()["items"]
    assert any(i["characterId"] == str(character_id) for i in items)


@pytest.mark.asyncio
async def test_history_and_audit(
    client: AsyncClient,
    db_session: AsyncSession,
    redis_client,
    fake_adapter: FakeGameInventoryAdapter,
):
    user_tok = await _register_login(client, "h3_player", "h3_player@example.com")
    ch = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
        json={"name": "HistHero", "slotNumber": 1},
    )
    character_id = UUID(ch.json()["id"])
    profile_id = await _ensure_profile(db_session, character_id)
    fake_adapter.seed(profile_id, [], online=True)
    await redis_client.set(f"presence:character:{character_id}", "1")

    admin_tok = await _register_login(client, "h3_admin", "h3_admin@example.com")
    await _promote(db_session, "h3_admin", RoleCodes.ADMIN)
    await _invalidate(db_session, redis_client, "h3_admin")
    headers = {"Authorization": f"Bearer {admin_tok['accessToken']}"}

    grant = await client.post(
        f"/api/v1/admin/characters/{character_id}/inventory/items",
        headers=headers,
        json={
            "item": {"baseId": 15},
            "quantity": 2,
            "reason": "hist test reward",
            "idempotencyKey": "hist-grant-1",
        },
    )
    assert grant.status_code == 200, grant.text
    tx_id = grant.json()["transactionId"]

    hist = await client.get(
        f"/api/v1/admin/characters/{character_id}/inventory/history",
        headers=headers,
    )
    assert hist.status_code == 200, hist.text
    assert hist.json()["total"] >= 1
    assert any(i["transactionId"] == tx_id for i in hist.json()["items"])

    audit = await client.get(
        f"/api/v1/admin/inventory/transactions/{tx_id}/audit",
        headers=headers,
    )
    assert audit.status_code == 200, audit.text
    events = [e["event"] for e in audit.json()["events"]]
    assert "REQUEST_CREATED" in events
    assert "TRANSACTION_APPLIED" in events


@pytest.mark.asyncio
async def test_reconcile_quantity_mismatch_and_resolve(
    db_session: AsyncSession,
    redis_client,
    fake_adapter: FakeGameInventoryAdapter,
):
    from app.models import AccountStatus, Character, CharacterStatus
    from app.security.password import PasswordService

    account = Account(
        id=new_uuid7(),
        username="rec3_u",
        email="rec3@example.com",
        password_hash=PasswordService().hash_password("senha-segura-10"),
        status=AccountStatus.active,
    )
    db_session.add(account)
    await db_session.flush()
    character = Character(
        id=new_uuid7(),
        account_id=account.id,
        slot_number=1,
        name="Rec3Hero",
        status=CharacterStatus.active,
    )
    db_session.add(character)
    await db_session.flush()
    db_session.add(EngineProfile(character_id=character.id, server_id="skyrp-local-1", profile_id=9101))
    await db_session.commit()

    # grant authoritative then drift live
    await redis_client.set(f"presence:character:{character.id}", "1")
    fake_adapter.seed(9101, [], online=True)
    tx = InventoryTransactionService(db_session, redis_client, fake_adapter)
    await tx.grant_item(
        character_id=character.id,
        item={"baseId": 15},
        quantity=1,
        actor=InventoryOperationActor(created_by_type=CreatedByType.ADMIN, created_by_id=str(account.id), account_id=account.id),
        reason="seed gold",
        idempotency_key="rec3-grant",
    )
    await db_session.commit()

    fake_adapter.seed(9101, [GameInventoryEntry(base_id=15, count=5)], online=True)
    svc = InventoryReconciliationService(db_session, redis_client, fake_adapter)
    actor = InventoryOperationActor(created_by_type=CreatedByType.ADMIN, created_by_id=str(account.id), account_id=account.id)
    report = await svc.inspect_character(character.id, force_live_read=True, actor=actor)
    assert any(i.divergence_type in {"QUANTITY_MISMATCH", "EXTRA_ITEM"} for i in report.items)

    result = await svc.reconcile_inventory(character.id, actor=actor)
    assert result.status in {"RESOLVED", "REQUIRES_RECONCILIATION"}
    live = await fake_adapter.get_inventory(9101)
    assert sum(e.count for e in live.entries if e.base_id == 15) == 1


@pytest.mark.asyncio
async def test_uncertain_transaction_classification(
    db_session: AsyncSession,
    redis_client,
    fake_adapter: FakeGameInventoryAdapter,
):
    from app.models import AccountStatus, Character, CharacterStatus
    from app.security.password import PasswordService

    account = Account(
        id=new_uuid7(),
        username="unc_u",
        email="unc@example.com",
        password_hash=PasswordService().hash_password("senha-segura-10"),
        status=AccountStatus.active,
    )
    db_session.add(account)
    await db_session.flush()
    character = Character(
        id=new_uuid7(),
        account_id=account.id,
        slot_number=1,
        name="UncHero",
        status=CharacterStatus.active,
    )
    db_session.add(character)
    await db_session.flush()
    db_session.add(EngineProfile(character_id=character.id, server_id="skyrp-local-1", profile_id=9102))
    await db_session.commit()
    await redis_client.set(f"presence:character:{character.id}", "1")
    fake_adapter.seed(9102, [GameInventoryEntry(base_id=15, count=1)], online=True)
    fake_adapter.simulate_timeout_after_write()

    tx = InventoryTransactionService(db_session, redis_client, fake_adapter)
    result = await tx.grant_item(
        character_id=character.id,
        item={"baseId": 15},
        quantity=2,
        actor=InventoryOperationActor(created_by_type=CreatedByType.SYSTEM, created_by_id="sys"),
        reason="uncertain",
        idempotency_key="unc-1",
    )
    assert result.status == "REQUIRES_RECONCILIATION"
    await db_session.commit()

    # live has 2 (replace authoritative) despite timeout
    svc = InventoryReconciliationService(db_session, redis_client, fake_adapter)
    report = await svc.inspect_character(
        character.id,
        force_live_read=True,
        actor=InventoryOperationActor(created_by_type=CreatedByType.SYSTEM, created_by_id="sys"),
    )
    assert report.summary.get("uncertainTransactions", 0) >= 1
    assert any(
        u.get("classification") == "OPERATION_WAS_APPLIED" for u in report.uncertain_transactions
    )


@pytest.mark.asyncio
async def test_reconcile_endpoint_rbac(client: AsyncClient, db_session: AsyncSession, redis_client, fake_adapter):
    user_tok = await _register_login(client, "rr_p", "rr_p@example.com")
    ch = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
        json={"name": "RrHero", "slotNumber": 1},
    )
    character_id = ch.json()["id"]
    r = await client.post(
        f"/api/v1/admin/characters/{character_id}/inventory/reconcile",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
        json={"forceLiveRead": True},
    )
    assert r.status_code == 403

    admin_tok = await _register_login(client, "rr_a", "rr_a@example.com")
    await _promote(db_session, "rr_a", RoleCodes.SUPERADMIN)
    await _invalidate(db_session, redis_client, "rr_a")
    await _ensure_profile(db_session, UUID(character_id))
    r2 = await client.post(
        f"/api/v1/admin/characters/{character_id}/inventory/reconcile",
        headers={"Authorization": f"Bearer {admin_tok['accessToken']}"},
        json={"forceLiveRead": False},
    )
    assert r2.status_code == 200, r2.text
    assert "reconciliationId" in r2.json()


@pytest.mark.asyncio
async def test_never_synced_flag(
    client: AsyncClient,
    db_session: AsyncSession,
    redis_client,
    fake_adapter: FakeGameInventoryAdapter,
):
    user_tok = await _register_login(client, "ns_p", "ns_p@example.com")
    ch = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
        json={"name": "NsHero", "slotNumber": 1},
    )
    character_id = UUID(ch.json()["id"])
    await _ensure_profile(db_session, character_id)

    admin_tok = await _register_login(client, "ns_a", "ns_a@example.com")
    await _promote(db_session, "ns_a", RoleCodes.ADMIN)
    await _invalidate(db_session, redis_client, "ns_a")

    r = await client.get(
        f"/api/v1/admin/characters/{character_id}/inventory",
        headers={"Authorization": f"Bearer {admin_tok['accessToken']}"},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["source"] == "AUTHORITATIVE"
    assert body["sourceApi"] == "BACKEND"
    assert body["neverSynced"] is False
    assert body["items"] == []


@pytest.mark.asyncio
async def test_missing_and_extra_items(
    db_session: AsyncSession,
    redis_client,
    fake_adapter: FakeGameInventoryAdapter,
):
    from app.models import AccountStatus, Character, CharacterStatus
    from app.security.password import PasswordService

    account = Account(
        id=new_uuid7(),
        username="me_u",
        email="me@example.com",
        password_hash=PasswordService().hash_password("senha-segura-10"),
        status=AccountStatus.active,
    )
    db_session.add(account)
    await db_session.flush()
    character = Character(
        id=new_uuid7(),
        account_id=account.id,
        slot_number=1,
        name="MeHero",
        status=CharacterStatus.active,
    )
    db_session.add(character)
    await db_session.flush()
    db_session.add(EngineProfile(character_id=character.id, server_id="skyrp-local-1", profile_id=9201))
    await db_session.commit()
    await redis_client.set(f"presence:character:{character.id}", "1")
    fake_adapter.seed(9201, [], online=True)
    tx = InventoryTransactionService(db_session, redis_client, fake_adapter)
    actor = InventoryOperationActor(created_by_type=CreatedByType.SYSTEM, created_by_id="sys")
    await tx.grant_item(
        character_id=character.id,
        item={"baseId": 15},
        quantity=1,
        actor=actor,
        reason="seed gold",
        idempotency_key="me-gold",
    )
    await tx.grant_item(
        character_id=character.id,
        item={"baseId": 77495},
        quantity=1,
        actor=actor,
        reason="seed sword",
        idempotency_key="me-sword",
    )
    await db_session.commit()

    fake_adapter.seed(
        9201,
        [GameInventoryEntry(base_id=15, count=1), GameInventoryEntry(base_id=0xABCDEF, count=1)],
        online=True,
    )
    svc = InventoryReconciliationService(db_session, redis_client, fake_adapter)
    report = await svc.inspect_character(
        character.id,
        force_live_read=True,
        actor=actor,
    )
    types = {i.divergence_type for i in report.items}
    assert "MISSING_ITEM" in types
    assert "EXTRA_ITEM" in types or "UNREGISTERED_RUNTIME_ITEM" in types


def test_stacks_summed_no_order_divergence():
    a = [
        {"baseId": 15, "count": 1, "worn": False},
        {"baseId": 15, "count": 2, "worn": False},
    ]
    b = [
        {"baseId": 15, "count": 2, "worn": False},
        {"baseId": 15, "count": 1, "worn": False},
    ]
    ha = inventory_canonical_hash(aggregate_quantities(a))
    hb = inventory_canonical_hash(aggregate_quantities(b))
    assert ha == hb
    assert aggregate_quantities(a)[15]["quantity"] == 3


@pytest.mark.asyncio
async def test_cancel_requires_reason_and_rejects_applied(
    client: AsyncClient,
    db_session: AsyncSession,
    redis_client,
    fake_adapter: FakeGameInventoryAdapter,
):
    user_tok = await _register_login(client, "c3_p", "c3_p@example.com")
    ch = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
        json={"name": "C3Hero", "slotNumber": 1},
    )
    character_id = UUID(ch.json()["id"])
    await _ensure_profile(db_session, character_id)
    fake_adapter.seed(await _ensure_profile(db_session, character_id), [], online=False)

    admin_tok = await _register_login(client, "c3_a", "c3_a@example.com")
    await _promote(db_session, "c3_a", RoleCodes.ADMIN)
    await _invalidate(db_session, redis_client, "c3_a")
    headers = {"Authorization": f"Bearer {admin_tok['accessToken']}"}

    grant = await client.post(
        f"/api/v1/admin/characters/{character_id}/inventory/items",
        headers=headers,
        json={
            "item": {"baseId": 15},
            "quantity": 1,
            "reason": "queue for cancel",
            "idempotencyKey": "c3-grant-1",
        },
    )
    assert grant.status_code == 200
    assert grant.json()["status"] == "APPLIED"

    from app.models.inventory import InventoryCommandRow, InventoryCommandStatusDb

    leftover = InventoryCommandRow(
        id=new_uuid7(),
        character_id=character_id,
        status=InventoryCommandStatusDb.PENDING,
        payload_json={"operation": "ADD", "item": {"baseId": 15}, "quantity": 1},
        attempts=0,
        max_attempts=5,
    )
    db_session.add(leftover)
    await db_session.commit()
    command_id = leftover.id

    bad = await client.post(
        f"/api/v1/admin/characters/{character_id}/inventory/commands/{command_id}/cancel",
        headers=headers,
        json={"reason": "x"},
    )
    assert bad.status_code == 422

    ok = await client.post(
        f"/api/v1/admin/characters/{character_id}/inventory/commands/{command_id}/cancel",
        headers=headers,
        json={"reason": "Operação criada por engano"},
    )
    assert ok.status_code == 200
    assert ok.json()["status"] == "CANCELLED"

    again = await client.post(
        f"/api/v1/admin/characters/{character_id}/inventory/commands/{command_id}/cancel",
        headers=headers,
        json={"reason": "Tentar de novo"},
    )
    assert again.status_code == 409


@pytest.mark.asyncio
async def test_force_refresh_offline_does_not_require_engine(
    client: AsyncClient,
    db_session: AsyncSession,
    redis_client,
    fake_adapter: FakeGameInventoryAdapter,
):
    user_tok = await _register_login(client, "fr_p", "fr_p@example.com")
    ch = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
        json={"name": "FrHero", "slotNumber": 1},
    )
    character_id = UUID(ch.json()["id"])
    await _ensure_profile(db_session, character_id)

    admin_tok = await _register_login(client, "fr_a", "fr_a@example.com")
    await _promote(db_session, "fr_a", RoleCodes.ADMIN)
    await _invalidate(db_session, redis_client, "fr_a")

    r = await client.get(
        f"/api/v1/admin/characters/{character_id}/inventory?forceRefresh=true",
        headers={"Authorization": f"Bearer {admin_tok['accessToken']}"},
    )
    assert r.status_code == 200
    assert r.json()["online"] is False


@pytest.mark.asyncio
async def test_resolve_requires_reason(
    db_session: AsyncSession,
    redis_client,
    fake_adapter: FakeGameInventoryAdapter,
):
    from app.models import AccountStatus, Character, CharacterStatus
    from app.security.password import PasswordService
    from app.services.inventory.query import InventoryQueryService

    account = Account(
        id=new_uuid7(),
        username="rs_u",
        email="rs@example.com",
        password_hash=PasswordService().hash_password("senha-segura-10"),
        status=AccountStatus.active,
    )
    db_session.add(account)
    await db_session.flush()
    character = Character(
        id=new_uuid7(),
        account_id=account.id,
        slot_number=1,
        name="RsHero",
        status=CharacterStatus.active,
    )
    db_session.add(character)
    await db_session.flush()
    db_session.add(EngineProfile(character_id=character.id, server_id="skyrp-local-1", profile_id=9301))
    await db_session.commit()
    await redis_client.set(f"presence:character:{character.id}", "1")
    fake_adapter.seed(9301, [GameInventoryEntry(base_id=15, count=1)], online=True)
    await InventoryQueryService(db_session, redis_client, fake_adapter).get_character_inventory(character.id)
    await db_session.commit()
    fake_adapter.seed(9301, [GameInventoryEntry(base_id=15, count=2)], online=True)

    actor = InventoryOperationActor(
        created_by_type=CreatedByType.ADMIN, created_by_id=str(account.id), account_id=account.id
    )
    svc = InventoryReconciliationService(db_session, redis_client, fake_adapter)
    report = await svc.inspect_character(character.id, force_live_read=True, actor=actor)
    with pytest.raises(ValueError):
        await svc.resolve_divergence(
            report.reconciliation_id,
            resolution=ReconciliationResolution.IGNORE_DIVERGENCE,
            actor=actor,
            reason="x",
            idempotency_key="rs-1",
        )
