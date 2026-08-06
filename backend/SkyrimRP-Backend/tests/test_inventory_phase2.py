"""Testes Fase 2 — mutações, idempotência, locks, offline, auditoria."""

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
from app.domain.inventory.item_matching import normalize_item_reference
from app.domain.inventory.types import GameInventoryEntry
from app.domain.permissions import RoleCodes
from app.models import Account, AccountRole, EngineProfile, Role
from app.models.inventory import InventoryAuditLogRow, InventoryCommandRow, InventoryCommandStatusDb
from app.services.inventory.entry_ops import add_item_to_entries, remove_item_from_entries
from app.services.inventory.lock import InventoryDistributedLock, InventoryLockError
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


def test_add_to_existing_stack():
    ref = normalize_item_reference(base_id=15)
    entries = [{"baseId": 15, "count": 2, "customFlag": True}]
    new_e, before, after = add_item_to_entries(entries, ref, 3)
    assert before == 2 and after == 5
    assert new_e[0]["customFlag"] is True
    assert new_e[0]["count"] == 5


def test_add_without_stack():
    ref = normalize_item_reference(base_id=77591)
    new_e, before, after = add_item_to_entries([], ref, 1)
    assert before == 0 and after == 1
    assert new_e[0]["baseId"] == 77591


def test_add_does_not_merge_equipped():
    ref = normalize_item_reference(base_id=15)
    entries = [{"baseId": 15, "count": 1, "worn": True, "soul": "grand"}]
    new_e, _, after = add_item_to_entries(entries, ref, 2)
    assert len(new_e) == 2
    assert new_e[0]["worn"] is True and new_e[0]["soul"] == "grand"
    assert new_e[1]["count"] == 2 and "worn" not in new_e[1]
    assert after == 3


def test_remove_preserves_unknown_and_prefers_unequipped():
    ref = normalize_item_reference(base_id=15)
    entries = [
        {"baseId": 15, "count": 1, "worn": True, "tag": "eq"},
        {"baseId": 15, "count": 5, "tag": "bag"},
    ]
    new_e, before, after = remove_item_from_entries(entries, ref, 3)
    assert before == 6 and after == 3
    assert any(e.get("worn") for e in new_e)
    bag = next(e for e in new_e if not e.get("worn"))
    assert bag["count"] == 2 and bag["tag"] == "bag"


def test_remove_insufficient_atomic():
    ref = normalize_item_reference(base_id=15)
    entries = [{"baseId": 15, "count": 2}]
    from app.services.inventory.entry_ops import EntryMutationError

    with pytest.raises(EntryMutationError) as ei:
        remove_item_from_entries(entries, ref, 5)
    assert ei.value.code == "INSUFFICIENT_QUANTITY"
    assert entries[0]["count"] == 2


def test_reject_zero_quantity():
    ref = normalize_item_reference(base_id=15)
    from app.services.inventory.entry_ops import EntryMutationError

    with pytest.raises(EntryMutationError):
        add_item_to_entries([], ref, 0)


@pytest.mark.asyncio
async def test_lock_token_release(redis_client):
    lock = InventoryDistributedLock(redis_client, acquire_timeout_seconds=1.0, ttl_seconds=5)
    cid = new_uuid7()
    h1 = await lock.acquire(cid)
    with pytest.raises(InventoryLockError):
        await InventoryDistributedLock(redis_client, acquire_timeout_seconds=0.3, ttl_seconds=5).acquire(cid)
    await lock.release(h1)
    h2 = await lock.acquire(cid)
    assert h2.token != h1.token
    await lock.release(h2)


@pytest.mark.asyncio
async def test_grant_online_and_idempotency(
    client: AsyncClient,
    db_session: AsyncSession,
    redis_client,
    fake_adapter: FakeGameInventoryAdapter,
):
    user_tok = await _register_login(client, "g2_player", "g2_player@example.com")
    ch = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
        json={"name": "G2Hero", "slotNumber": 1},
    )
    character_id = UUID(ch.json()["id"])
    profile_id = await _ensure_profile(db_session, character_id)
    fake_adapter.seed(profile_id, [GameInventoryEntry(base_id=15, count=1)], online=True)
    await redis_client.set(f"presence:character:{character_id}", "1")

    admin_tok = await _register_login(client, "g2_admin", "g2_admin@example.com")
    await _promote(db_session, "g2_admin", RoleCodes.ADMIN)
    await _invalidate(db_session, redis_client, "g2_admin")
    headers = {"Authorization": f"Bearer {admin_tok['accessToken']}"}

    payload = {
        "item": {"baseId": 15, "pluginName": "Skyrim.esm"},
        "quantity": 2,
        "reason": "Recompensa de evento",
        "idempotencyKey": "event-g2-hero-reward-1",
    }
    r1 = await client.post(f"/api/v1/admin/characters/{character_id}/inventory/items", headers=headers, json=payload)
    assert r1.status_code == 200, r1.text
    body1 = r1.json()
    assert body1["status"] == "APPLIED"
    assert body1["characterOnline"] is True
    assert body1["result"]["previousQuantity"] == 1
    assert body1["result"]["currentQuantity"] == 3

    r2 = await client.post(f"/api/v1/admin/characters/{character_id}/inventory/items", headers=headers, json=payload)
    assert r2.status_code == 200, r2.text
    assert r2.json()["transactionId"] == body1["transactionId"]
    assert r2.json()["idempotentReplay"] is True

    conflict = dict(payload)
    conflict["quantity"] = 9
    r3 = await client.post(f"/api/v1/admin/characters/{character_id}/inventory/items", headers=headers, json=conflict)
    assert r3.status_code == 400


@pytest.mark.asyncio
async def test_remove_online_and_rbac(
    client: AsyncClient,
    db_session: AsyncSession,
    redis_client,
    fake_adapter: FakeGameInventoryAdapter,
):
    user_tok = await _register_login(client, "rm_player", "rm_player@example.com")
    ch = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
        json={"name": "RmHero", "slotNumber": 1},
    )
    character_id = UUID(ch.json()["id"])
    profile_id = await _ensure_profile(db_session, character_id)
    fake_adapter.seed(profile_id, [GameInventoryEntry(base_id=15, count=5)], online=True)
    await redis_client.set(f"presence:character:{character_id}", "1")

    # sem permissão
    r = await client.request(
        "DELETE",
        f"/api/v1/admin/characters/{character_id}/inventory/items",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
        json={
            "item": {"baseId": 15},
            "quantity": 1,
            "reason": "teste",
            "idempotencyKey": "rm-noperm-1",
        },
    )
    assert r.status_code == 403

    admin_tok = await _register_login(client, "rm_admin", "rm_admin@example.com")
    await _promote(db_session, "rm_admin", RoleCodes.ADMIN)
    await _invalidate(db_session, redis_client, "rm_admin")
    headers = {"Authorization": f"Bearer {admin_tok['accessToken']}"}
    r2 = await client.request(
        "DELETE",
        f"/api/v1/admin/characters/{character_id}/inventory/items",
        headers=headers,
        json={
            "item": {"baseId": 15},
            "quantity": 2,
            "reason": "Remoção administrativa",
            "idempotencyKey": "rm-admin-1",
        },
    )
    assert r2.status_code == 200, r2.text
    assert r2.json()["status"] == "APPLIED"
    assert r2.json()["result"]["currentQuantity"] == 3


@pytest.mark.asyncio
async def test_offline_command_and_login_processing(
    client: AsyncClient,
    db_session: AsyncSession,
    redis_client,
    fake_adapter: FakeGameInventoryAdapter,
):
    user_tok = await _register_login(client, "off2_player", "off2_player@example.com")
    ch = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
        json={"name": "Off2Hero", "slotNumber": 1},
    )
    character_id = UUID(ch.json()["id"])
    profile_id = await _ensure_profile(db_session, character_id)
    fake_adapter.seed(profile_id, [], online=False)

    admin_tok = await _register_login(client, "off2_admin", "off2_admin@example.com")
    await _promote(db_session, "off2_admin", RoleCodes.ADMIN)
    await _invalidate(db_session, redis_client, "off2_admin")
    headers = {"Authorization": f"Bearer {admin_tok['accessToken']}"}

    r = await client.post(
        f"/api/v1/admin/characters/{character_id}/inventory/items",
        headers=headers,
        json={
            "item": {"baseId": 77591},
            "quantity": 1,
            "reason": "Offline grant",
            "idempotencyKey": "off2-grant-1",
        },
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] == "QUEUED"
    assert body["characterOnline"] is False
    assert body["commandStatus"] == "PENDING"
    command_id = body["commandId"]

    cmds = await client.get(f"/api/v1/admin/characters/{character_id}/inventory/commands", headers=headers)
    assert cmds.status_code == 200
    assert any(c["commandId"] == command_id for c in cmds.json()["items"])

    # login processing
    fake_adapter.set_online(profile_id, True)
    await redis_client.set(f"presence:character:{character_id}", "1")
    ready = await client.post(
        "/internal/v1/game/inventory/character-ready",
        headers={"X-Service-Key": "test-service-key"},
        json={"profileId": profile_id, "characterId": str(character_id)},
    )
    assert ready.status_code == 200, ready.text
    assert ready.json()["applied"] >= 1

    inv = await fake_adapter.get_inventory(profile_id)
    assert sum(e.count for e in inv.entries if e.base_id == 77591) == 1


@pytest.mark.asyncio
async def test_cancel_pending_command(
    client: AsyncClient,
    db_session: AsyncSession,
    redis_client,
    fake_adapter: FakeGameInventoryAdapter,
):
    user_tok = await _register_login(client, "cancel_p", "cancel_p@example.com")
    ch = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
        json={"name": "CancelHero", "slotNumber": 1},
    )
    character_id = UUID(ch.json()["id"])
    await _ensure_profile(db_session, character_id)

    admin_tok = await _register_login(client, "cancel_a", "cancel_a@example.com")
    await _promote(db_session, "cancel_a", RoleCodes.ADMIN)
    await _invalidate(db_session, redis_client, "cancel_a")
    headers = {"Authorization": f"Bearer {admin_tok['accessToken']}"}

    r = await client.post(
        f"/api/v1/admin/characters/{character_id}/inventory/items",
        headers=headers,
        json={
            "item": {"baseId": 15},
            "quantity": 1,
            "reason": "to cancel",
            "idempotencyKey": "cancel-cmd-1",
        },
    )
    command_id = r.json()["commandId"]
    cancel = await client.post(
        f"/api/v1/admin/characters/{character_id}/inventory/commands/{command_id}/cancel",
        headers=headers,
        json={"reason": "Operação criada para personagem incorreto"},
    )
    assert cancel.status_code == 200, cancel.text
    assert cancel.json()["status"] == "CANCELLED"


@pytest.mark.asyncio
async def test_insufficient_and_audit(
    client: AsyncClient,
    db_session: AsyncSession,
    redis_client,
    fake_adapter: FakeGameInventoryAdapter,
):
    user_tok = await _register_login(client, "ins_p", "ins_p@example.com")
    ch = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
        json={"name": "InsHero", "slotNumber": 1},
    )
    character_id = UUID(ch.json()["id"])
    profile_id = await _ensure_profile(db_session, character_id)
    fake_adapter.seed(profile_id, [GameInventoryEntry(base_id=15, count=1)], online=True)
    await redis_client.set(f"presence:character:{character_id}", "1")

    admin_tok = await _register_login(client, "ins_a", "ins_a@example.com")
    await _promote(db_session, "ins_a", RoleCodes.ADMIN)
    await _invalidate(db_session, redis_client, "ins_a")
    headers = {"Authorization": f"Bearer {admin_tok['accessToken']}"}

    r = await client.request(
        "DELETE",
        f"/api/v1/admin/characters/{character_id}/inventory/items",
        headers=headers,
        json={
            "item": {"baseId": 15},
            "quantity": 10,
            "reason": "too much",
            "idempotencyKey": "ins-fail-1",
        },
    )
    assert r.status_code == 200
    assert r.json()["status"] == "FAILED"
    assert r.json()["errorCode"] == "INSUFFICIENT_QUANTITY"
    # inventário intacto
    snap = await fake_adapter.get_inventory(profile_id)
    assert sum(e.count for e in snap.entries if e.base_id == 15) == 1

    logs = (
        await db_session.scalars(
            select(InventoryAuditLogRow).where(InventoryAuditLogRow.character_id == character_id)
        )
    ).all()
    assert any(l.action == "inventory.transaction.failed" for l in logs)
    failed = next(l for l in logs if l.action == "inventory.transaction.failed")
    assert failed.previous_quantity == 1


@pytest.mark.asyncio
async def test_timeout_requires_reconciliation(db_session: AsyncSession, redis_client, fake_adapter):
    from app.models import AccountStatus, Character, CharacterStatus
    from app.security.password import PasswordService

    account = Account(
        id=new_uuid7(),
        username="recon_u",
        email="recon@example.com",
        password_hash=PasswordService().hash_password("senha-segura-10"),
        status=AccountStatus.active,
    )
    db_session.add(account)
    await db_session.flush()
    character = Character(
        id=new_uuid7(),
        account_id=account.id,
        slot_number=1,
        name="ReconHero",
        status=CharacterStatus.active,
    )
    db_session.add(character)
    await db_session.flush()
    db_session.add(EngineProfile(character_id=character.id, server_id="skyrp-local-1", profile_id=9001))
    await db_session.commit()
    await redis_client.set(f"presence:character:{character.id}", "1")
    fake_adapter.seed(9001, [GameInventoryEntry(base_id=15, count=1)], online=True)
    fake_adapter.simulate_timeout_after_write()

    svc = InventoryTransactionService(db_session, redis_client, fake_adapter)
    result = await svc.grant_item(
        character_id=character.id,
        item={"baseId": 15},
        quantity=1,
        actor=InventoryOperationActor(
            created_by_type=CreatedByType.ADMIN,
            created_by_id=str(account.id),
            account_id=account.id,
        ),
        reason="timeout test",
        idempotency_key="timeout-recon-1",
    )
    assert result.status == "REQUIRES_RECONCILIATION"
    # escrita ocorreu no fake
    assert sum(e.count for e in (await fake_adapter.get_inventory(9001)).entries if e.base_id == 15) == 2


@pytest.mark.asyncio
async def test_divergent_confirm_requires_reconciliation(db_session: AsyncSession, redis_client, fake_adapter):
    from app.models import AccountStatus, Character, CharacterStatus
    from app.security.password import PasswordService

    account = Account(
        id=new_uuid7(),
        username="div_u",
        email="div@example.com",
        password_hash=PasswordService().hash_password("senha-segura-10"),
        status=AccountStatus.active,
    )
    db_session.add(account)
    await db_session.flush()
    character = Character(
        id=new_uuid7(),
        account_id=account.id,
        slot_number=1,
        name="DivHero",
        status=CharacterStatus.active,
    )
    db_session.add(character)
    await db_session.flush()
    db_session.add(EngineProfile(character_id=character.id, server_id="skyrp-local-1", profile_id=9002))
    await db_session.commit()
    await redis_client.set(f"presence:character:{character.id}", "1")
    fake_adapter.seed(9002, [], online=True)
    fake_adapter.simulate_divergent_confirm()

    svc = InventoryTransactionService(db_session, redis_client, fake_adapter)
    result = await svc.grant_item(
        character_id=character.id,
        item={"baseId": 15},
        quantity=1,
        actor=InventoryOperationActor(created_by_type=CreatedByType.SYSTEM, created_by_id="sys"),
        reason="divergent",
        idempotency_key="div-recon-1",
    )
    assert result.status == "REQUIRES_RECONCILIATION"


@pytest.mark.asyncio
async def test_concurrent_mutations_serialized(db_session: AsyncSession, redis_client, fake_adapter):
    """Lock impede aquisição paralela; mutações sequenciais sob lock somam corretamente."""
    from app.models import AccountStatus, Character, CharacterStatus
    from app.security.password import PasswordService

    account = Account(
        id=new_uuid7(),
        username="conc_u",
        email="conc@example.com",
        password_hash=PasswordService().hash_password("senha-segura-10"),
        status=AccountStatus.active,
    )
    db_session.add(account)
    await db_session.flush()
    character = Character(
        id=new_uuid7(),
        account_id=account.id,
        slot_number=1,
        name="ConcHero",
        status=CharacterStatus.active,
    )
    db_session.add(character)
    await db_session.flush()
    db_session.add(EngineProfile(character_id=character.id, server_id="skyrp-local-1", profile_id=9003))
    await db_session.commit()
    await redis_client.set(f"presence:character:{character.id}", "1")
    fake_adapter.seed(9003, [], online=True)

    lock = InventoryDistributedLock(redis_client, acquire_timeout_seconds=0.4, ttl_seconds=5)
    h = await lock.acquire(character.id)

    async def try_second():
        with pytest.raises(InventoryLockError):
            await InventoryDistributedLock(redis_client, acquire_timeout_seconds=0.3, ttl_seconds=5).acquire(
                character.id
            )

    await try_second()
    await lock.release(h)

    svc = InventoryTransactionService(db_session, redis_client, fake_adapter)
    r1 = await svc.grant_item(
        character_id=character.id,
        item={"baseId": 15},
        quantity=1,
        actor=InventoryOperationActor(created_by_type=CreatedByType.SYSTEM, created_by_id="sys"),
        reason="concurrent 1",
        idempotency_key="conc-key-1",
    )
    r2 = await svc.grant_item(
        character_id=character.id,
        item={"baseId": 15},
        quantity=1,
        actor=InventoryOperationActor(created_by_type=CreatedByType.SYSTEM, created_by_id="sys"),
        reason="concurrent 2",
        idempotency_key="conc-key-2",
    )
    assert r1.status == "APPLIED" and r2.status == "APPLIED"
    total = sum(e.count for e in (await fake_adapter.get_inventory(9003)).entries if e.base_id == 15)
    assert total == 2
    assert fake_adapter._actor_resolution_count.get(9003, 0) >= 2
    assert fake_adapter.last_actor_ids.get(9003) is not None


@pytest.mark.asyncio
async def test_legacy_give_uses_transaction_service(
    client: AsyncClient,
    db_session: AsyncSession,
    redis_client,
    fake_adapter: FakeGameInventoryAdapter,
):
    user_tok = await _register_login(client, "leg_p", "leg_p@example.com")
    ch = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
        json={"name": "LegHero", "slotNumber": 1},
    )
    character_id = UUID(ch.json()["id"])
    profile_id = await _ensure_profile(db_session, character_id)
    fake_adapter.seed(profile_id, [], online=True)
    await redis_client.set(f"presence:character:{character_id}", "1")

    admin_tok = await _register_login(client, "leg_a", "leg_a@example.com")
    await _promote(db_session, "leg_a", RoleCodes.ADMIN)
    await _invalidate(db_session, redis_client, "leg_a")

    r = await client.post(
        "/api/v1/admin/inventory/give",
        headers={"Authorization": f"Bearer {admin_tok['accessToken']}"},
        json={"characterId": str(character_id), "baseId": 15, "count": 4, "reason": "legado"},
    )
    assert r.status_code == 200, r.text
    assert "DEPRECATED" in (r.json().get("note") or "")
    total = sum(e.count for e in (await fake_adapter.get_inventory(profile_id)).entries if e.base_id == 15)
    assert total == 4


@pytest.mark.asyncio
async def test_commands_order_and_actor_fresh(
    db_session: AsyncSession,
    redis_client,
    fake_adapter: FakeGameInventoryAdapter,
):
    from app.models import AccountStatus, Character, CharacterStatus
    from app.security.password import PasswordService

    account = Account(
        id=new_uuid7(),
        username="ord_u",
        email="ord@example.com",
        password_hash=PasswordService().hash_password("senha-segura-10"),
        status=AccountStatus.active,
    )
    db_session.add(account)
    await db_session.flush()
    character = Character(
        id=new_uuid7(),
        account_id=account.id,
        slot_number=1,
        name="OrdHero",
        status=CharacterStatus.active,
    )
    db_session.add(character)
    await db_session.flush()
    db_session.add(EngineProfile(character_id=character.id, server_id="skyrp-local-1", profile_id=9004))
    await db_session.commit()

    svc = InventoryTransactionService(db_session, redis_client, fake_adapter)
    # offline queue two commands
    await svc.grant_item(
        character_id=character.id,
        item={"baseId": 15},
        quantity=1,
        actor=InventoryOperationActor(created_by_type=CreatedByType.SYSTEM, created_by_id="sys"),
        reason="first",
        idempotency_key="ord-1",
    )
    await svc.grant_item(
        character_id=character.id,
        item={"baseId": 15},
        quantity=2,
        actor=InventoryOperationActor(created_by_type=CreatedByType.SYSTEM, created_by_id="sys"),
        reason="second",
        idempotency_key="ord-2",
    )
    cmds = (
        await db_session.scalars(
            select(InventoryCommandRow)
            .where(InventoryCommandRow.character_id == character.id)
            .order_by(InventoryCommandRow.created_at.asc())
        )
    ).all()
    assert len(cmds) == 2
    assert cmds[0].status == InventoryCommandStatusDb.PENDING

    fake_adapter.seed(9004, [], online=True)
    await redis_client.set(f"presence:character:{character.id}", "1")
    before_actors = fake_adapter._actor_resolution_count.get(9004, 0)
    result = await svc.process_pending_commands(character.id)
    assert result.applied == 2
    assert fake_adapter._actor_resolution_count.get(9004, 0) > before_actors
    total = sum(e.count for e in (await fake_adapter.get_inventory(9004)).entries if e.base_id == 15)
    assert total == 3


@pytest.mark.asyncio
async def test_grant_rbac(client: AsyncClient, db_session: AsyncSession, redis_client, fake_adapter):
    user_tok = await _register_login(client, "grb_p", "grb_p@example.com")
    ch = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
        json={"name": "GrbHero", "slotNumber": 1},
    )
    character_id = ch.json()["id"]
    r = await client.post(
        f"/api/v1/admin/characters/{character_id}/inventory/items",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
        json={
            "item": {"baseId": 15},
            "quantity": 1,
            "reason": "nope",
            "idempotencyKey": "grb-deny-1",
        },
    )
    assert r.status_code == 403
