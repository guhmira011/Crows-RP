from __future__ import annotations

import asyncio

import pytest
from httpx import AsyncClient

from app.security.password import PasswordService


async def register(client: AsyncClient, username="lucas", email="lucas@example.com", password="uma senha longa"):
    return await client.post(
        "/api/v1/auth/register",
        json={"username": username, "email": email, "password": password},
    )


async def login(client: AsyncClient, login="lucas", password="uma senha longa"):
    return await client.post("/api/v1/auth/login", json={"login": login, "password": password})


@pytest.mark.asyncio
async def test_register_and_password_hash(client: AsyncClient, password_service: PasswordService, db_session):
    r = await register(client)
    assert r.status_code == 201
    body = r.json()
    assert body["username"] == "lucas"
    assert "password" not in body
    assert "password_hash" not in body

    from sqlalchemy import select
    from app.models import Account

    account = await db_session.scalar(select(Account).where(Account.username == "lucas"))
    assert account is not None
    assert account.password_hash.startswith("$argon2")
    assert password_service.verify_password("uma senha longa", account.password_hash)
    assert not password_service.verify_password("errada", account.password_hash)


@pytest.mark.asyncio
async def test_duplicate_username_and_email(client: AsyncClient):
    assert (await register(client)).status_code == 201
    r1 = await register(client, username="lucas", email="other@example.com")
    assert r1.status_code == 409
    r2 = await register(client, username="other", email="lucas@example.com")
    assert r2.status_code == 409


@pytest.mark.asyncio
async def test_login_valid_and_invalid(client: AsyncClient):
    await register(client)
    ok = await login(client)
    assert ok.status_code == 200
    data = ok.json()
    assert "accessToken" in data and "refreshToken" in data
    assert data["account"]["username"] == "lucas"

    by_email = await login(client, login="lucas@example.com")
    assert by_email.status_code == 200

    bad = await login(client, password="senha errada!")
    assert bad.status_code == 401
    assert bad.json()["error"]["code"] == "INVALID_CREDENTIALS"


@pytest.mark.asyncio
async def test_account_lock(client: AsyncClient):
    await register(client)
    for _ in range(3):
        await login(client, password="senha errada!!")
    locked = await login(client)
    assert locked.status_code == 403
    assert locked.json()["error"]["code"] == "ACCOUNT_LOCKED"


@pytest.mark.asyncio
async def test_refresh_rotation_and_reuse(client: AsyncClient):
    await register(client)
    logged = (await login(client)).json()
    refresh1 = logged["refreshToken"]

    rotated = await client.post("/api/v1/auth/refresh", json={"refreshToken": refresh1})
    assert rotated.status_code == 200
    refresh2 = rotated.json()["refreshToken"]
    assert refresh2 != refresh1

    reuse = await client.post("/api/v1/auth/refresh", json={"refreshToken": refresh1})
    assert reuse.status_code == 401
    assert reuse.json()["error"]["code"] == "TOKEN_REVOKED"

    # token rotacionado continua válido (hash antigo não encontra sessão)
    still_ok = await client.post("/api/v1/auth/refresh", json={"refreshToken": refresh2})
    assert still_ok.status_code == 200


@pytest.mark.asyncio
async def test_logout_and_me(client: AsyncClient):
    await register(client)
    logged = (await login(client)).json()
    headers = {"Authorization": f"Bearer {logged['accessToken']}"}
    me = await client.get("/api/v1/auth/me", headers=headers)
    assert me.status_code == 200
    body = me.json()
    assert body["account"]["username"] == "lucas"
    assert "roles" in body
    assert "permissions" in body
    assert "password_hash" not in body
    assert "password_hash" not in body["account"]

    out = await client.post("/api/v1/auth/logout", json={"refreshToken": logged["refreshToken"]})
    assert out.status_code == 204
    refresh = await client.post("/api/v1/auth/refresh", json={"refreshToken": logged["refreshToken"]})
    assert refresh.status_code == 401


@pytest.mark.asyncio
async def test_health(client: AsyncClient):
    r = await client.get("/health")
    assert r.status_code == 200
