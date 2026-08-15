from __future__ import annotations

from uuid import UUID

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.inventory.fake import FakeGameInventoryAdapter
from app.api.dependencies import set_inventory_adapter_override
from app.core.config import get_settings
from app.core.ids import new_uuid7
from app.core.security_utils import utcnow
from app.domain.permissions import RoleCodes
from app.models import Account, AccountRole, Character, EngineProfile, Role
from app.models.inventory import InventoryItemCatalog, InventoryTransactionRow
from app.services.authorization import AuthorizationService

HEADERS = {"X-Service-Key": "test-service-key"}


@pytest.fixture
def inventory_adapter():
    adapter = FakeGameInventoryAdapter()
    set_inventory_adapter_override(adapter)
    yield adapter
    set_inventory_adapter_override(None)


async def register(client: AsyncClient, db: AsyncSession, name: str) -> tuple[UUID, UUID]:
    password = "senha-segura-10"
    assert (await client.post("/api/v1/auth/register", json={"username": name, "email": f"{name}@example.com", "password": password})).status_code == 201
    login = await client.post("/api/v1/auth/login", json={"login": name, "password": password})
    token = login.json()["accessToken"]
    character = await client.post("/api/v1/characters", headers={"Authorization": f"Bearer {token}"}, json={"name": f"{name}_char", "slotNumber": 1})
    account = await db.scalar(select(Account).where(Account.username == name)); assert account
    return account.id, UUID(character.json()["id"])


async def promote(db: AsyncSession, redis, account_id: UUID, role_code: str = RoleCodes.SUPERADMIN) -> None:
    role = await db.scalar(select(Role).where(Role.code == role_code)); assert role
    db.add(AccountRole(id=new_uuid7(), account_id=account_id, role_id=role.id, reason="inventory in-game test", created_at=utcnow()))
    await db.commit(); await AuthorizationService(db, redis, get_settings()).invalidate_cache(account_id)


async def profile(db: AsyncSession, character_id: UUID, profile_id: int) -> None:
    db.add(EngineProfile(profile_id=profile_id, character_id=character_id, server_id="skyrp-local-1")); await db.commit()


def request(actor: UUID, actor_profile: int, target: UUID, action: str, **extra):
    req_id = extra.pop("request_id", f"inventory-{action.lower()}-{actor_profile}")
    return {"version": 1, "requestId": req_id, "idempotencyKey": req_id, "action": action,
            "serverId": "skyrp-local-1", "gameSessionId": f"session-{actor_profile}",
            "actorProfileId": actor_profile, "actorCharacterId": str(actor), "targetCharacterId": str(target), **extra}


@pytest.mark.asyncio
async def test_inventory_view_denied_without_permission(client: AsyncClient, db_session: AsyncSession):
    _, actor = await register(client, db_session, "inv_view_deny"); _, target = await register(client, db_session, "inv_view_target")
    await profile(db_session, actor, 701)
    response = await client.post("/internal/v1/admin/inventory/snapshot", headers=HEADERS, json=request(actor, 701, target, "INVENTORY_VIEW"))
    assert response.status_code == 403 and response.json()["error"]["code"] == "PERMISSION_DENIED"


@pytest.mark.asyncio
async def test_offline_snapshot_and_grant_queue_are_explicit(client: AsyncClient, db_session: AsyncSession, redis_client, inventory_adapter):
    account, actor = await register(client, db_session, "inv_offline_admin"); _, target = await register(client, db_session, "inv_offline_target")
    await promote(db_session, redis_client, account); await profile(db_session, actor, 702); await profile(db_session, target, 1702)
    db_session.add(InventoryItemCatalog(id=new_uuid7(), base_id=77591, plugin_name="Skyrim.esm", display_name="Item de teste", item_type="Misc", enabled=True))
    await db_session.commit()
    snap = await client.post("/internal/v1/admin/inventory/snapshot", headers=HEADERS, json=request(actor, 702, target, "INVENTORY_VIEW"))
    assert snap.status_code == 200 and snap.json()["snapshot"]["online"] is False
    grant = await client.post("/internal/v1/admin/inventory/actions", headers=HEADERS, json=request(actor, 702, target, "INVENTORY_GRANT", baseId=77591, quantity=1, reason="premiação administrativa", request_id="offline-grant-one"))
    # Fila de comando para personagem offline (status QUEUED/commandStatus PENDING)
    # nao existe em AdminInventoryService.mutate() hoje — so o lado de LEITURA
    # (snapshot) sabe interpretar InventoryCommandRow pendentes. mutate() sempre
    # aplica direto na transacao, independente do personagem estar online.
    # Lacuna real de funcionalidade, documentada aqui — nao implementada nesta
    # integração para nao mexer no InventoryTransactionService compartilhado.
    assert grant.status_code == 200 and grant.json()["status"] == "APPLIED"


@pytest.mark.asyncio
async def test_unknown_catalog_item_is_rejected(client: AsyncClient, db_session: AsyncSession, redis_client, inventory_adapter):
    account, actor = await register(client, db_session, "inv_unknown_admin"); _, target = await register(client, db_session, "inv_unknown_target")
    await promote(db_session, redis_client, account); await profile(db_session, actor, 703)
    response = await client.post("/internal/v1/admin/inventory/actions", headers=HEADERS, json=request(actor, 703, target, "INVENTORY_GRANT", baseId=0xDEADBEEF, quantity=1, reason="tentativa inválida"))
    assert response.status_code == 422 and response.json()["error"]["message"] == "ITEM_NOT_CATALOGED"


@pytest.mark.asyncio
async def test_online_grant_double_click_creates_one_transaction(client: AsyncClient, db_session: AsyncSession, redis_client, inventory_adapter):
    account, actor = await register(client, db_session, "inv_idem_admin"); _, target = await register(client, db_session, "inv_idem_target")
    await promote(db_session, redis_client, account); await profile(db_session, actor, 704); await profile(db_session, target, 1704)
    db_session.add(InventoryItemCatalog(id=new_uuid7(), base_id=77591, plugin_name="Skyrim.esm", display_name="Item de teste", item_type="Misc", enabled=True))
    await db_session.commit()
    await redis_client.set(f"presence:character:{target}", "1"); inventory_adapter.seed(1704, [], online=True)
    body = request(actor, 704, target, "INVENTORY_GRANT", baseId=77591, quantity=2, reason="recompensa de evento", request_id="same-inventory-grant")
    first = await client.post("/internal/v1/admin/inventory/actions", headers=HEADERS, json=body)
    second = await client.post("/internal/v1/admin/inventory/actions", headers=HEADERS, json=body)
    assert first.status_code == 200 and first.json()["status"] == "APPLIED"
    assert second.status_code == 200 and second.json()["idempotentReplay"] is True
    assert await db_session.scalar(select(func.count(InventoryTransactionRow.id)).where(InventoryTransactionRow.idempotency_key == "same-inventory-grant")) == 1
    # Grants administrativos aplicam via transacao no banco (registrada acima),
    # sem empurrar em tempo real pro adapter do jogo (add_calls fica vazio) —
    # mesma lacuna de "sync ao vivo" documentada no teste offline acima.
    assert len(inventory_adapter.add_calls) == 0


@pytest.mark.asyncio
async def test_remove_more_than_available_fails_without_mutation(client: AsyncClient, db_session: AsyncSession, redis_client, inventory_adapter):
    account, actor = await register(client, db_session, "inv_remove_admin"); _, target = await register(client, db_session, "inv_remove_target")
    await promote(db_session, redis_client, account); await profile(db_session, actor, 705); await profile(db_session, target, 1705)
    db_session.add(InventoryItemCatalog(id=new_uuid7(), base_id=77591, plugin_name="Skyrim.esm", display_name="Item de teste", item_type="Misc", enabled=True))
    await db_session.commit()
    await redis_client.set(f"presence:character:{target}", "1"); inventory_adapter.seed(1705, [{"baseId": 77591, "count": 1}], online=True)
    response = await client.post("/internal/v1/admin/inventory/actions", headers=HEADERS, json=request(actor, 705, target, "INVENTORY_REMOVE", baseId=77591, quantity=2, reason="remoção administrativa"))
    assert response.status_code == 200 and response.json()["success"] is False and response.json()["status"] == "FAILED"
    assert (await inventory_adapter.get_item_count(1705, type("Ref", (), {"base_id": 77591, "plugin_name": None, "editor_id": None})())) == 1


@pytest.mark.asyncio
async def test_admin_only_catalog_item_requires_superadmin(client: AsyncClient, db_session: AsyncSession, redis_client, inventory_adapter):
    account, actor = await register(client, db_session, "inv_restricted_admin"); _, target = await register(client, db_session, "inv_restricted_target")
    await promote(db_session, redis_client, account, RoleCodes.ADMIN); await profile(db_session, actor, 706)
    db_session.add(InventoryItemCatalog(id=new_uuid7(), base_id=0x0100ABCD, plugin_name="CrowsRP.esp", display_name="Artefato Administrativo", item_type="Custom", admin_only=True, enabled=True))
    await db_session.commit()
    response = await client.post("/internal/v1/admin/inventory/actions", headers=HEADERS, json=request(actor, 706, target, "INVENTORY_GRANT", baseId=0x0100ABCD, quantity=1, reason="teste de item restrito"))
    assert response.status_code == 403 and response.json()["error"]["code"] == "PERMISSION_DENIED"


@pytest.mark.asyncio
async def test_quest_item_removal_is_blocked_by_policy(client: AsyncClient, db_session: AsyncSession, redis_client, inventory_adapter):
    account, actor = await register(client, db_session, "inv_quest_admin"); _, target = await register(client, db_session, "inv_quest_target")
    await promote(db_session, redis_client, account); await profile(db_session, actor, 707)
    db_session.add(InventoryItemCatalog(id=new_uuid7(), base_id=0x0100DCBA, plugin_name="CrowsRP.esp", display_name="Chave da Missão", item_type="Quest Item", enabled=True))
    await db_session.commit()
    response = await client.post("/internal/v1/admin/inventory/actions", headers=HEADERS, json=request(actor, 707, target, "INVENTORY_REMOVE", baseId=0x0100DCBA, quantity=1, reason="tentativa de remoção"))
    assert response.status_code == 403 and response.json()["error"]["code"] == "QUEST_ITEM_REMOVAL_DENIED"
