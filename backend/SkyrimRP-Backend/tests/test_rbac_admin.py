from __future__ import annotations

from datetime import timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ids import new_uuid7
from app.core.security_utils import utcnow
from app.domain.permissions import RoleCodes
from app.models import Account, AccountRole, Role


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


@pytest.mark.asyncio
async def test_user_cannot_access_admin(client: AsyncClient):
    tok = await _register_login(client, "user1", "user1@example.com")
    r = await client.get(
        "/api/v1/admin/users",
        headers={"Authorization": f"Bearer {tok['accessToken']}"},
    )
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "PERMISSION_DENIED"


@pytest.mark.asyncio
async def test_me_returns_roles_permissions(client: AsyncClient, db_session: AsyncSession):
    tok = await _register_login(client, "user2", "user2@example.com")
    me = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok['accessToken']}"})
    assert me.status_code == 200
    body = me.json()
    assert "USER" in body["roles"]
    assert "account.self.read" in body["permissions"]


@pytest.mark.asyncio
async def test_moderator_can_search_users(client: AsyncClient, db_session: AsyncSession, redis_client):
    await _register_login(client, "target", "target@example.com")
    mod_tok = await _register_login(client, "mod1", "mod1@example.com")
    await _promote(db_session, "mod1", RoleCodes.MODERATOR)
    from app.services.authorization import AuthorizationService
    from app.core.config import get_settings

    mod = await db_session.scalar(select(Account).where(Account.username == "mod1"))
    await AuthorizationService(db_session, redis_client, get_settings()).invalidate_cache(mod.id)

    r = await client.get(
        "/api/v1/admin/users?q=target",
        headers={"Authorization": f"Bearer {mod_tok['accessToken']}"},
    )
    assert r.status_code == 200, r.text
    assert r.json()["total"] >= 1


@pytest.mark.asyncio
async def test_admin_soft_ban_blocks_ticket(client: AsyncClient, db_session: AsyncSession, redis_client):
    user_tok = await _register_login(client, "victim", "victim@example.com")
    ch = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
        json={"name": "Victus", "slotNumber": 1},
    )
    assert ch.status_code == 201, ch.text
    cid = ch.json()["id"]
    await client.post(
        f"/api/v1/characters/{cid}/select",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
    )

    admin_tok = await _register_login(client, "admin1", "admin1@example.com")
    await _promote(db_session, "admin1", RoleCodes.ADMIN)
    admin = await db_session.scalar(select(Account).where(Account.username == "admin1"))
    victim = await db_session.scalar(select(Account).where(Account.username == "victim"))
    from app.services.authorization import AuthorizationService
    from app.core.config import get_settings

    await AuthorizationService(db_session, redis_client, get_settings()).invalidate_cache(admin.id)

    expires = (utcnow() + timedelta(hours=2)).isoformat()
    ban = await client.post(
        f"/api/v1/admin/users/{victim.id}/punishments",
        headers={"Authorization": f"Bearer {admin_tok['accessToken']}"},
        json={"type": "SOFT_BAN", "reason": "exploit confirmado", "expiresAt": expires},
    )
    assert ban.status_code == 201, ban.text

    ticket = await client.post(
        "/api/v1/game/tickets",
        headers={"Authorization": f"Bearer {user_tok['accessToken']}"},
    )
    assert ticket.status_code == 403
    assert ticket.json()["error"]["code"] == "ACCOUNT_PUNISHED"


@pytest.mark.asyncio
async def test_admin_cannot_punish_superadmin(client: AsyncClient, db_session: AsyncSession, redis_client):
    await _register_login(client, "superx", "superx@example.com")
    await _promote(db_session, "superx", RoleCodes.SUPERADMIN)
    admin_tok = await _register_login(client, "admin2", "admin2@example.com")
    await _promote(db_session, "admin2", RoleCodes.ADMIN)
    admin = await db_session.scalar(select(Account).where(Account.username == "admin2"))
    super_acc = await db_session.scalar(select(Account).where(Account.username == "superx"))
    from app.services.authorization import AuthorizationService
    from app.core.config import get_settings

    await AuthorizationService(db_session, redis_client, get_settings()).invalidate_cache(admin.id)

    r = await client.post(
        f"/api/v1/admin/users/{super_acc.id}/punishments",
        headers={"Authorization": f"Bearer {admin_tok['accessToken']}"},
        json={"type": "WARNING", "reason": "teste hierarquia"},
    )
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "ROLE_HIERARCHY_VIOLATION"


@pytest.mark.asyncio
async def test_last_superadmin_protected(client: AsyncClient, db_session: AsyncSession, redis_client):
    from app.core.errors import AppError, LAST_SUPERADMIN_PROTECTED
    from app.services.authorization import AuthorizationService
    from app.core.config import get_settings

    await _register_login(client, "onlysuper", "onlysuper@example.com")
    await _promote(db_session, "onlysuper", RoleCodes.SUPERADMIN)
    s1 = await db_session.scalar(select(Account).where(Account.username == "onlysuper"))
    authz = AuthorizationService(db_session, redis_client, get_settings())
    role_sa = await db_session.scalar(select(Role).where(Role.code == RoleCodes.SUPERADMIN))
    with pytest.raises(AppError) as exc:
        await authz.protect_last_superadmin(s1.id, RoleCodes.SUPERADMIN)
    assert exc.value.code == LAST_SUPERADMIN_PROTECTED


@pytest.mark.asyncio
async def test_moderator_duration_limit(client: AsyncClient, db_session: AsyncSession, redis_client):
    await _register_login(client, "victim2", "victim2@example.com")
    mod_tok = await _register_login(client, "mod2", "mod2@example.com")
    await _promote(db_session, "mod2", RoleCodes.MODERATOR)
    mod = await db_session.scalar(select(Account).where(Account.username == "mod2"))
    victim = await db_session.scalar(select(Account).where(Account.username == "victim2"))
    from app.services.authorization import AuthorizationService
    from app.core.config import get_settings

    await AuthorizationService(db_session, redis_client, get_settings()).invalidate_cache(mod.id)

    expires = (utcnow() + timedelta(days=3)).isoformat()
    r = await client.post(
        f"/api/v1/admin/users/{victim.id}/punishments",
        headers={"Authorization": f"Bearer {mod_tok['accessToken']}"},
        json={"type": "TEMP_SUSPENSION", "reason": "muito longo", "expiresAt": expires},
    )
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "INVALID_PUNISHMENT_DURATION"


@pytest.mark.asyncio
async def test_permanent_ban_requires_elevation(client: AsyncClient, db_session: AsyncSession, redis_client):
    await _register_login(client, "victim3", "victim3@example.com")
    admin_tok = await _register_login(client, "admin3", "admin3@example.com", "senha-segura-10")
    await _promote(db_session, "admin3", RoleCodes.SUPERADMIN)
    admin = await db_session.scalar(select(Account).where(Account.username == "admin3"))
    victim = await db_session.scalar(select(Account).where(Account.username == "victim3"))
    from app.services.authorization import AuthorizationService
    from app.core.config import get_settings

    await AuthorizationService(db_session, redis_client, get_settings()).invalidate_cache(admin.id)

    r = await client.post(
        f"/api/v1/admin/users/{victim.id}/punishments",
        headers={"Authorization": f"Bearer {admin_tok['accessToken']}"},
        json={"type": "PERMANENT_BAN", "reason": "cheat grave"},
    )
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "ADMIN_ELEVATION_REQUIRED"

    elev = await client.post(
        "/api/v1/admin/elevation",
        headers={"Authorization": f"Bearer {admin_tok['accessToken']}"},
        json={"password": "senha-segura-10"},
    )
    assert elev.status_code == 200, elev.text
    token = elev.json()["elevationToken"]
    r2 = await client.post(
        f"/api/v1/admin/users/{victim.id}/punishments",
        headers={
            "Authorization": f"Bearer {admin_tok['accessToken']}",
            "X-Admin-Elevation": token,
        },
        json={"type": "PERMANENT_BAN", "reason": "cheat grave"},
    )
    assert r2.status_code == 201, r2.text
