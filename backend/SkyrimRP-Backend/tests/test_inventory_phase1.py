"""Testes Fase 1 — Inventory Service (leitura, catálogo, adapter, endpoint admin)."""

from __future__ import annotations

import json
from uuid import UUID

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.inventory.fake import FakeGameInventoryAdapter
from app.api.dependencies import set_inventory_adapter_override
from app.core.ids import new_uuid7
from app.domain.inventory.types import GameInventoryEntry, GameItemReference
from app.domain.permissions import RoleCodes
from app.models import Account, AccountRole, Character, EngineProfile, Role
from app.services.inventory.catalog import ItemCatalogService, format_unknown_item_name
from app.services.inventory.query import InventoryQueryService


async def _register_login(client: AsyncClient, username: str, email: str, password: str = "senha-segura-10"):
    r = await client.post(
        "/api/v1/auth/register",
        json={"username": username, "email": email, "password": password},
    )
    assert r.status_code == 201, r.text
    login = await client.post("/api/v1/auth/login", json={"login": username, "password": password})
    assert login.status_code == 200, login.text
    return login.json()


async def _promote(db: AsyncSession, username: str, role_code: str) -> Account:
    account = await db.scalar(select(Account).where(Account.username == username))
    role = await db.scalar(select(Role).where(Role.code == role_code))
    assert account and role
    from app.core.security_utils import utcnow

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


async def _invalidate_admin(db: AsyncSession, redis_client, username: str) -> None:
    from app.core.config import get_settings
    from app.services.authorization import AuthorizationService

    admin = await db.scalar(select(Account).where(Account.username == username))
    assert admin
    await AuthorizationService(db, redis_client, get_settings()).invalidate_cache(admin.id)


async def _ensure_profile(db: AsyncSession, character_id: UUID, preferred_profile_id: int | None = None) -> int:
    existing = await db.scalar(select(EngineProfile).where(EngineProfile.character_id == character_id))
    if existing is not None:
        return int(existing.profile_id)
    profile = EngineProfile(
        character_id=character_id,
        server_id="skyrp-local-1",
        **({"profile_id": preferred_profile_id} if preferred_profile_id is not None else {}),
    )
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


@pytest.mark.asyncio
async def test_catalog_resolves_known_and_unknown():
    svc = ItemCatalogService()
    iron = svc.resolve_from_memory(77495)
    assert iron.display_name == "Espada de Ferro"
    assert not iron.is_unknown

    unknown = svc.resolve_from_memory(0xDEADBEEF)
    assert unknown.is_unknown
    assert format_unknown_item_name(0xDEADBEEF) in (unknown.display_name or "")


@pytest.mark.asyncio
async def test_fake_adapter_list_and_count():
    adapter = FakeGameInventoryAdapter()
    adapter.seed(
        42,
        [
            GameInventoryEntry(base_id=15, count=100),
            GameInventoryEntry(base_id=77495, count=1, worn=True),
        ],
    )
    caps = adapter.get_capabilities()
    assert caps.can_list_inventory
    snap = await adapter.get_inventory(42)
    assert len(snap.entries) == 2
    assert await adapter.get_item_count(42, GameItemReference(base_id=15)) == 100


@pytest.mark.asyncio
async def test_admin_inventory_read_online(
    client: AsyncClient,
    db_session: AsyncSession,
    redis_client,
    fake_adapter: FakeGameInventoryAdapter,
):
    user_tok = await _register_login(client, "inv_player", "inv_player@example.com")
    ch = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
        json={"name": "InvHero", "slotNumber": 1},
    )
    assert ch.status_code == 201, ch.text
    character_id = UUID(ch.json()["id"])
    profile_id = await _ensure_profile(db_session, character_id, 1001)
    fake_adapter.seed(profile_id, [], online=True)
    await redis_client.set(f"presence:character:{character_id}", "1")

    admin_tok = await _register_login(client, "inv_admin", "inv_admin@example.com")
    await _promote(db_session, "inv_admin", RoleCodes.ADMIN)
    await _invalidate_admin(db_session, redis_client, "inv_admin")
    headers = {"Authorization": f"Bearer {admin_tok['accessToken']}"}
    grant = await client.post(
        f"/api/v1/admin/characters/{character_id}/inventory/items",
        headers=headers,
        json={
            "item": {"baseId": 77495},
            "quantity": 2,
            "reason": "seed iron sword",
            "idempotencyKey": "phase1-grant-sword",
        },
    )
    assert grant.status_code == 200, grant.text

    r = await client.get(
        f"/api/v1/admin/characters/{character_id}/inventory",
        headers=headers,
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["online"] is True
    assert body["source"] == "AUTHORITATIVE"
    assert len(body["items"]) == 1
    iron = body["items"][0]
    assert iron["baseId"] == 77495
    assert iron["quantity"] == 2
    assert iron["displayName"] == "Espada de Ferro"


@pytest.mark.asyncio
async def test_admin_inventory_offline_uses_empty_or_cache(
    client: AsyncClient,
    db_session: AsyncSession,
    redis_client,
    fake_adapter: FakeGameInventoryAdapter,
):
    user_tok = await _register_login(client, "off_player", "off_player@example.com")
    ch = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
        json={"name": "OffHero", "slotNumber": 1},
    )
    character_id = UUID(ch.json()["id"])
    await _ensure_profile(db_session, character_id, 2002)

    admin_tok = await _register_login(client, "off_admin", "off_admin@example.com")
    await _promote(db_session, "off_admin", RoleCodes.ADMIN)
    await _invalidate_admin(db_session, redis_client, "off_admin")

    r = await client.get(
        f"/api/v1/admin/characters/{character_id}/inventory",
        headers={"Authorization": f"Bearer {admin_tok['accessToken']}"},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["online"] is False
    assert body["source"] == "AUTHORITATIVE"
    assert body["items"] == []


@pytest.mark.asyncio
async def test_admin_inventory_requires_permission(client: AsyncClient, db_session: AsyncSession):
    user_tok = await _register_login(client, "no_perm", "no_perm@example.com")
    ch = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
        json={"name": "NoPermHero", "slotNumber": 1},
    )
    character_id = ch.json()["id"]
    r = await client.get(
        f"/api/v1/admin/characters/{character_id}/inventory",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
    )
    assert r.status_code == 403


@pytest.mark.asyncio
async def test_inventory_query_filter(
    client: AsyncClient,
    db_session: AsyncSession,
    redis_client,
    fake_adapter: FakeGameInventoryAdapter,
):
    user_tok = await _register_login(client, "flt_player", "flt_player@example.com")
    ch = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
        json={"name": "FltHero", "slotNumber": 1},
    )
    character_id = UUID(ch.json()["id"])
    await _ensure_profile(db_session, character_id, 3003)
    await redis_client.set(f"presence:character:{character_id}", "1")
    fake_adapter.seed(3003, [], online=True)

    admin_tok = await _register_login(client, "flt_admin", "flt_admin@example.com")
    await _promote(db_session, "flt_admin", RoleCodes.ADMIN)
    await _invalidate_admin(db_session, redis_client, "flt_admin")
    headers = {"Authorization": f"Bearer {admin_tok['accessToken']}"}
    for base_id, qty, key in ((77495, 1, "flt-sword"), (15, 50, "flt-gold")):
        g = await client.post(
            f"/api/v1/admin/characters/{character_id}/inventory/items",
            headers=headers,
            json={"item": {"baseId": base_id}, "quantity": qty, "reason": "filter seed", "idempotencyKey": key},
        )
        assert g.status_code == 200, g.text

    r = await client.get(
        f"/api/v1/admin/characters/{character_id}/inventory?q=iron",
        headers=headers,
    )
    assert r.status_code == 200, r.text
    items = r.json()["items"]
    assert len(items) == 1
    assert items[0]["baseId"] == 77495


@pytest.mark.asyncio
async def test_skymp_adapter_bridge_roundtrip(redis_client):
    import asyncio

    from app.adapters.inventory.skymp import (
        INVENTORY_QUERY_QUEUE_KEY,
        INVENTORY_QUERY_RESULT_PREFIX,
        SkyMpInventoryAdapter,
    )

    adapter = SkyMpInventoryAdapter(redis_client, query_timeout_seconds=2.0, poll_interval_seconds=0.05)

    async def responder():
        for _ in range(40):
            raw = await redis_client.lpop(INVENTORY_QUERY_QUEUE_KEY)
            if raw:
                data = json.loads(raw)
                result = {
                    "requestId": data["requestId"],
                    "profileId": data["profileId"],
                    "actorId": 0xFF000001,
                    "online": True,
                    "entries": [{"baseId": 15, "count": 3}],
                }
                await redis_client.set(
                    f"{INVENTORY_QUERY_RESULT_PREFIX}{data['requestId']}",
                    json.dumps(result),
                )
                await redis_client.expire(f"{INVENTORY_QUERY_RESULT_PREFIX}{data['requestId']}", 30)
                return
            await asyncio.sleep(0.05)

    task = asyncio.create_task(responder())
    snap = await adapter.get_inventory(55)
    await task
    assert snap.online is True
    assert snap.entries[0].base_id == 15
    assert snap.entries[0].count == 3
    caps = adapter.get_capabilities()
    assert caps.can_list_inventory is True
    assert caps.can_add_item is True
    assert caps.can_remove_item is True
    assert caps.can_update_item_instance is False
    assert any("Crows" in n or "ScampServer" in n for n in caps.notes)


@pytest.mark.asyncio
async def test_query_service_persists_snapshot(db_session: AsyncSession, redis_client, fake_adapter):
    from app.models import AccountStatus, CharacterStatus
    from app.security.password import PasswordService

    pwd = PasswordService().hash_password("senha-segura-10")
    account = Account(
        id=new_uuid7(),
        username="snap_user",
        email="snap@example.com",
        password_hash=pwd,
        status=AccountStatus.active,
    )
    db_session.add(account)
    await db_session.flush()
    character = Character(
        id=new_uuid7(),
        account_id=account.id,
        slot_number=1,
        name="SnapHero",
        status=CharacterStatus.active,
    )
    db_session.add(character)
    await db_session.flush()
    db_session.add(EngineProfile(profile_id=4004, character_id=character.id, server_id="skyrp-local-1"))
    await db_session.commit()

    await redis_client.set(f"presence:character:{character.id}", "1")
    fake_adapter.seed(4004, [], online=True)

    from app.domain.inventory.enums import CreatedByType
    from app.services.inventory.transactions import InventoryOperationActor, InventoryTransactionService

    tx = InventoryTransactionService(db_session, redis_client, fake_adapter)
    await tx.grant_item(
        character_id=character.id,
        item={"baseId": 15},
        quantity=7,
        actor=InventoryOperationActor(created_by_type=CreatedByType.SYSTEM, created_by_id="sys"),
        reason="seed snapshot",
        idempotency_key="snap-grant-7",
    )
    await db_session.commit()

    svc = InventoryQueryService(db_session, redis_client, fake_adapter, ItemCatalogService(db_session))
    snap = await svc.get_character_inventory(character.id)
    assert snap.source.value == "AUTHORITATIVE"
    assert snap.total_quantity_for(15) == 7
    await db_session.commit()

    await redis_client.delete(f"presence:character:{character.id}")
    snap2 = await svc.get_character_inventory(character.id)
    assert snap2.total_quantity_for(15) == 7
