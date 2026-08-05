from __future__ import annotations

import asyncio

import pytest
from httpx import AsyncClient


async def auth_headers(client: AsyncClient) -> dict[str, str]:
    await client.post(
        "/api/v1/auth/register",
        json={"username": "player1", "email": "p1@example.com", "password": "uma senha longa"},
    )
    login = await client.post("/api/v1/auth/login", json={"login": "player1", "password": "uma senha longa"})
    token = login.json()["accessToken"]
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.asyncio
async def test_create_list_select_character(client: AsyncClient):
    headers = await auth_headers(client)
    created = await client.post(
        "/api/v1/characters",
        headers=headers,
        json={"name": "Dovah", "slotNumber": 1},
    )
    assert created.status_code == 201
    body = created.json()
    assert body["name"] == "Dovah"
    assert "profileId" not in body
    assert "skympProfileId" not in body

    listed = await client.get("/api/v1/characters", headers=headers)
    assert listed.status_code == 200
    assert len(listed.json()) == 1

    cid = body["id"]
    selected = await client.post(f"/api/v1/characters/{cid}/select", headers=headers)
    assert selected.status_code == 200
    assert selected.json()["id"] == cid


@pytest.mark.asyncio
async def test_character_limit(client: AsyncClient):
    headers = await auth_headers(client)
    for i in range(1, 4):
        r = await client.post(
            "/api/v1/characters",
            headers=headers,
            json={"name": f"Hero{i}", "slotNumber": i},
        )
        assert r.status_code == 201
    fourth = await client.post(
        "/api/v1/characters",
        headers=headers,
        json={"name": "Extra", "slotNumber": 1},
    )
    assert fourth.status_code == 409
    assert fourth.json()["error"]["code"] == "CHARACTER_LIMIT_REACHED"


@pytest.mark.asyncio
async def test_cannot_access_foreign_character(client: AsyncClient):
    headers1 = await auth_headers(client)
    created = await client.post(
        "/api/v1/characters",
        headers=headers1,
        json={"name": "Mine", "slotNumber": 1},
    )
    cid = created.json()["id"]

    await client.post(
        "/api/v1/auth/register",
        json={"username": "player2", "email": "p2@example.com", "password": "uma senha longa"},
    )
    login2 = await client.post("/api/v1/auth/login", json={"login": "player2", "password": "uma senha longa"})
    headers2 = {"Authorization": f"Bearer {login2.json()['accessToken']}"}

    foreign = await client.get(f"/api/v1/characters/{cid}", headers=headers2)
    assert foreign.status_code == 404
    assert foreign.json()["error"]["code"] == "CHARACTER_NOT_FOUND"
