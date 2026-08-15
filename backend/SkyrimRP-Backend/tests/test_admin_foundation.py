from __future__ import annotations

from uuid import UUID

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ids import new_uuid7
from app.core.security_utils import utcnow
from app.domain.permissions import PermissionCodes, RoleCodes
from app.models import Account, AccountRole, AdminAction, Character, EngineProfile, Permission, Role, RolePermission
from app.services.admin_realtime import AdminRealtimePublisher
from app.services.authorization import AuthorizationService
from app.core.config import get_settings

SERVICE_HEADERS = {"X-Service-Key": "test-service-key"}


async def _register_character(client: AsyncClient, username: str, slot: int = 1) -> tuple[dict, UUID]:
    password = "senha-segura-10"
    registered = await client.post(
        "/api/v1/auth/register",
        json={"username": username, "email": f"{username}@example.com", "password": password},
    )
    assert registered.status_code == 201, registered.text
    login = await client.post("/api/v1/auth/login", json={"login": username, "password": password})
    assert login.status_code == 200, login.text
    token = login.json()
    character = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {token['accessToken']}"},
        json={"name": f"{username}_char", "slotNumber": slot},
    )
    assert character.status_code == 201, character.text
    return token, UUID(character.json()["id"])


async def _promote(db: AsyncSession, redis, username: str, role_code: str) -> Account:
    account = await db.scalar(select(Account).where(Account.username == username))
    role = await db.scalar(select(Role).where(Role.code == role_code))
    assert account and role
    db.add(
        AccountRole(
            id=new_uuid7(),
            account_id=account.id,
            role_id=role.id,
            reason="admin foundation test",
            created_at=utcnow(),
        )
    )
    await db.commit()
    await AuthorizationService(db, redis, get_settings()).invalidate_cache(account.id)
    return account


async def _profile(db: AsyncSession, character_id: UUID, profile_id: int) -> None:
    db.add(
        EngineProfile(
            profile_id=profile_id,
            character_id=character_id,
            server_id="skyrp-local-1",
        )
    )
    await db.commit()


def _request(character_id: UUID, profile_id: int, *, action: str = "PLAYERS_READ", target: UUID | None = None):
    return {
        "version": 1,
        "requestId": f"request-{profile_id}",
        "idempotencyKey": f"idempotency-{profile_id}-{action}",
        "action": action,
        "serverId": "skyrp-local-1",
        "gameSessionId": f"game-session-{profile_id}",
        "actorProfileId": profile_id,
        "actorCharacterId": str(character_id),
        "targetCharacterId": str(target) if target else None,
    }


@pytest.mark.asyncio
async def test_internal_admin_fails_without_server_identity(client: AsyncClient):
    response = await client.post("/internal/v1/admin/authorize", json={})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "SERVER_NOT_AUTHORIZED"


@pytest.mark.asyncio
async def test_user_denied_and_denial_is_audited(
    client: AsyncClient, db_session: AsyncSession, redis_client
):
    _token, character_id = await _register_character(client, "foundation_user")
    account = await db_session.scalar(select(Account).where(Account.username == "foundation_user"))
    assert account
    await _profile(db_session, character_id, 301)

    response = await client.post(
        "/internal/v1/admin/authorize",
        headers=SERVICE_HEADERS,
        json=_request(character_id, 301),
    )
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "PERMISSION_DENIED"
    audit = await db_session.scalar(
        select(AdminAction).where(AdminAction.actor_account_id == account.id)
    )
    assert audit is not None
    assert audit.action_type == "ADMIN_ACTION_DENIED"
    assert audit.success is False
    assert audit.error_code == "PERMISSION_DENIED"
    assert audit.metadata_json["requestedAction"] == "PLAYERS_READ"


@pytest.mark.asyncio
async def test_moderator_can_read_players(
    client: AsyncClient, db_session: AsyncSession, redis_client
):
    _token, character_id = await _register_character(client, "foundation_mod")
    await _promote(db_session, redis_client, "foundation_mod", RoleCodes.MODERATOR)
    await _profile(db_session, character_id, 302)
    response = await client.post(
        "/internal/v1/admin/authorize",
        headers=SERVICE_HEADERS,
        json=_request(character_id, 302),
    )
    assert response.status_code == 200, response.text
    assert response.json()["authorized"] is True
    assert response.json()["permission"] == PermissionCodes.GAME_PLAYERS_READ
    assert PermissionCodes.GAME_PLAYERS_READ in response.json()["permissions"]
    assert "MODERATOR" in response.json()["roles"]


@pytest.mark.asyncio
async def test_admin_without_required_permission_is_denied(
    client: AsyncClient, db_session: AsyncSession, redis_client
):
    _token, character_id = await _register_character(client, "admin_without_permission")
    await _promote(db_session, redis_client, "admin_without_permission", RoleCodes.ADMIN)
    await _profile(db_session, character_id, 306)
    admin_role = await db_session.scalar(select(Role).where(Role.code == RoleCodes.ADMIN))
    permission = await db_session.scalar(
        select(Permission).where(Permission.code == PermissionCodes.GAME_PLAYER_KILL)
    )
    assert admin_role and permission
    link = await db_session.get(RolePermission, (admin_role.id, permission.id))
    assert link
    await db_session.delete(link)
    await db_session.commit()
    account = await db_session.scalar(select(Account).where(Account.username == "admin_without_permission"))
    assert account
    await AuthorizationService(db_session, redis_client, get_settings()).invalidate_cache(account.id)

    _target_token, target_character = await _register_character(client, "kill_target")
    response = await client.post(
        "/internal/v1/admin/authorize",
        headers=SERVICE_HEADERS,
        json=_request(character_id, 306, action="KILL", target=target_character),
    )
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "PERMISSION_DENIED"


@pytest.mark.asyncio
async def test_superadmin_can_manage_regular_user(
    client: AsyncClient, db_session: AsyncSession, redis_client
):
    _token, actor_character = await _register_character(client, "foundation_super")
    _target_token, target_character = await _register_character(client, "foundation_target")
    await _promote(db_session, redis_client, "foundation_super", RoleCodes.SUPERADMIN)
    await _profile(db_session, actor_character, 307)
    response = await client.post(
        "/internal/v1/admin/authorize",
        headers=SERVICE_HEADERS,
        json=_request(actor_character, 307, action="KILL", target=target_character),
    )
    assert response.status_code == 200, response.text
    assert response.json()["authorized"] is True


@pytest.mark.asyncio
async def test_admin_can_target_own_character_when_permission_is_granted(
    client: AsyncClient, db_session: AsyncSession, redis_client
):
    _token, actor_character = await _register_character(client, "foundation_self_target")
    await _promote(db_session, redis_client, "foundation_self_target", RoleCodes.SUPERADMIN)
    await _profile(db_session, actor_character, 308)
    response = await client.post(
        "/internal/v1/admin/authorize",
        headers=SERVICE_HEADERS,
        json=_request(actor_character, 308, action="KICK", target=actor_character),
    )
    assert response.status_code == 200, response.text
    assert response.json()["authorized"] is True
    assert response.json()["permission"] == PermissionCodes.PUNISHMENTS_KICK


@pytest.mark.asyncio
async def test_completed_operational_action_is_persistently_audited_and_idempotent(
    client: AsyncClient, db_session: AsyncSession, redis_client
):
    _token, actor_character = await _register_character(client, "foundation_operation")
    account = await _promote(db_session, redis_client, "foundation_operation", RoleCodes.SUPERADMIN)
    await _profile(db_session, actor_character, 309)
    body = _request(actor_character, 309, action="TELEPORT_COORDINATES", target=actor_character)
    body.update({"success": True, "metadata": {"worldOrCell": "3c:Skyrim.esm", "position": [1, 2, 3]}})
    first = await client.post("/internal/v1/admin/operations/complete", headers=SERVICE_HEADERS, json=body)
    second = await client.post("/internal/v1/admin/operations/complete", headers=SERVICE_HEADERS, json=body)
    assert first.status_code == 200, first.text
    assert second.status_code == 200, second.text
    assert second.json()["idempotentReplay"] is True
    rows = (await db_session.scalars(select(AdminAction).where(
        AdminAction.actor_account_id == account.id,
        AdminAction.action_type == "TELEPORT_COORDINATES",
    ))).all()
    assert len(rows) == 1
    assert rows[0].success is True
    assert rows[0].metadata_json["executor"] == "SKYMP"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("actor_name", "actor_role", "target_name", "target_role", "profile_id"),
    [
        ("hier_mod", RoleCodes.MODERATOR, "hier_admin", RoleCodes.ADMIN, 303),
        ("hier_admin2", RoleCodes.ADMIN, "hier_super", RoleCodes.SUPERADMIN, 304),
    ],
)
async def test_hierarchy_denies_equal_or_higher_target(
    client: AsyncClient,
    db_session: AsyncSession,
    redis_client,
    actor_name: str,
    actor_role: str,
    target_name: str,
    target_role: str,
    profile_id: int,
):
    _token, actor_character = await _register_character(client, actor_name)
    _token, target_character = await _register_character(client, target_name)
    await _promote(db_session, redis_client, actor_name, actor_role)
    await _promote(db_session, redis_client, target_name, target_role)
    await _profile(db_session, actor_character, profile_id)
    response = await client.post(
        "/internal/v1/admin/authorize",
        headers=SERVICE_HEADERS,
        json=_request(actor_character, profile_id, action="TELEPORT_TO", target=target_character),
    )
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "ROLE_HIERARCHY_VIOLATION"


@pytest.mark.asyncio
async def test_actor_identity_fields_are_rejected(
    client: AsyncClient, db_session: AsyncSession, redis_client
):
    _token, character_id = await _register_character(client, "forgery_mod")
    await _promote(db_session, redis_client, "forgery_mod", RoleCodes.MODERATOR)
    await _profile(db_session, character_id, 305)
    body = _request(character_id, 305)
    body["actorAccountId"] = str(new_uuid7())
    response = await client.post(
        "/internal/v1/admin/authorize", headers=SERVICE_HEADERS, json=body
    )
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_realtime_event_has_server_and_monotonic_sequence(redis_client):
    publisher = AdminRealtimePublisher(redis_client)
    first = await publisher.publish(
        server_id="server-test", event_type="ADMIN_ACTION_DENIED", payload={"errorCode": "DENIED"}
    )
    second = await publisher.publish(
        server_id="server-test", event_type="ADMIN_ACTIVITY_CREATED", payload={"action": "TEST"}
    )
    assert first.serverId == "server-test"
    assert first.sequence == 1
    assert second.sequence == 2
    assert first.version == 1


@pytest.mark.asyncio
async def test_internal_realtime_sequence_and_publish_are_service_only(client: AsyncClient):
    denied = await client.get("/internal/v1/admin/realtime/skyrp-local-1/sequence")
    assert denied.status_code == 401

    current = await client.get(
        "/internal/v1/admin/realtime/skyrp-local-1/sequence", headers=SERVICE_HEADERS
    )
    assert current.status_code == 200
    before = current.json()["sequence"]
    published = await client.post(
        "/internal/v1/admin/realtime/publish",
        headers=SERVICE_HEADERS,
        json={
            "version": 1,
            "serverId": "skyrp-local-1",
            "eventType": "PLAYER_UPSERT",
            "payload": {"player": {"characterId": "public-character-id"}},
        },
    )
    assert published.status_code == 200, published.text
    assert published.json()["sequence"] == before + 1
