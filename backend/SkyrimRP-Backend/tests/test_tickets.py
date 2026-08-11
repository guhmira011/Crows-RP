from __future__ import annotations

import asyncio

import pytest
from httpx import AsyncClient


async def setup_player(client: AsyncClient):
    await client.post(
        "/api/v1/auth/register",
        json={"username": "gamer", "email": "gamer@example.com", "password": "uma senha longa"},
    )
    login = await client.post("/api/v1/auth/login", json={"login": "gamer", "password": "uma senha longa"})
    headers = {"Authorization": f"Bearer {login.json()['accessToken']}"}
    created = await client.post(
        "/api/v1/characters",
        headers=headers,
        json={"name": "Warrior", "slotNumber": 1},
    )
    cid = created.json()["id"]
    await client.post(f"/api/v1/characters/{cid}/select", headers=headers)
    return headers, cid


@pytest.mark.asyncio
async def test_ticket_issue_consume_and_reuse(client: AsyncClient):
    headers, _ = await setup_player(client)
    issued = await client.post("/api/v1/game/tickets", headers=headers)
    assert issued.status_code == 201
    ticket = issued.json()["ticket"]
    assert "profileId" not in issued.json()
    assert len(ticket) >= 40

    consume = await client.post(
        "/internal/v1/game/tickets/consume",
        headers={"X-Service-Key": "test-service-key"},
        json={"ticket": ticket, "serverId": "skyrp-local-1"},
    )
    assert consume.status_code == 200
    data = consume.json()
    assert data["valid"] is True
    assert "profileId" not in data

    again = await client.post(
        "/internal/v1/game/tickets/consume",
        headers={"X-Service-Key": "test-service-key"},
        json={"ticket": ticket, "serverId": "skyrp-local-1"},
    )
    assert again.status_code in (404, 409)
    assert again.json()["error"]["code"] in ("TICKET_ALREADY_USED", "TICKET_INVALID")


@pytest.mark.asyncio
async def test_ticket_unauthorized_service(client: AsyncClient):
    headers, _ = await setup_player(client)
    issued = await client.post("/api/v1/game/tickets", headers=headers)
    ticket = issued.json()["ticket"]
    bad = await client.post(
        "/internal/v1/game/tickets/consume",
        headers={"X-Service-Key": "wrong"},
        json={"ticket": ticket, "serverId": "skyrp-local-1"},
    )
    assert bad.status_code == 401


@pytest.mark.asyncio
async def test_master_compat_session(client: AsyncClient):
    headers, _ = await setup_player(client)
    issued = await client.post("/api/v1/game/tickets", headers=headers)
    ticket = issued.json()["ticket"]

    session = await client.get(f"/api/servers/skyrp-local-1/sessions/{ticket}")
    assert session.status_code == 200
    user = session.json()["user"]
    assert isinstance(user["id"], int)
    assert user["id"] >= 1

    # Reconnect após restart do game server: mesma session deve resolver
    replay = await client.get(f"/api/servers/skyrp-local-1/sessions/{ticket}")
    assert replay.status_code == 200
    assert replay.json()["user"]["id"] == user["id"]


@pytest.mark.asyncio
async def test_concurrent_consume(client: AsyncClient):
    headers, _ = await setup_player(client)
    issued = await client.post("/api/v1/game/tickets", headers=headers)
    ticket = issued.json()["ticket"]

    async def consume_once():
        return await client.post(
            "/internal/v1/game/tickets/consume",
            headers={"X-Service-Key": "test-service-key"},
            json={"ticket": ticket, "serverId": "skyrp-local-1"},
        )

    results = await asyncio.gather(*[consume_once() for _ in range(8)])
    successes = [r for r in results if r.status_code == 200]
    failures = [r for r in results if r.status_code != 200]
    assert len(successes) == 1
    assert len(failures) == 7


@pytest.mark.asyncio
async def test_ticket_uses_newly_selected_character_not_stale_jwt_cid(client: AsyncClient):
    """Select B after A: ticket must bind to B even if access token still has cid=A."""
    await client.post(
        "/api/v1/auth/register",
        json={"username": "switcher", "email": "switcher@example.com", "password": "uma senha longa"},
    )
    login = await client.post("/api/v1/auth/login", json={"login": "switcher", "password": "uma senha longa"})
    headers = {"Authorization": f"Bearer {login.json()['accessToken']}"}

    a = await client.post("/api/v1/characters", headers=headers, json={"name": "OldHero", "slotNumber": 1})
    b = await client.post("/api/v1/characters", headers=headers, json={"name": "NewHero", "slotNumber": 2})
    cid_a = a.json()["id"]
    cid_b = b.json()["id"]

    await client.post(f"/api/v1/characters/{cid_a}/select", headers=headers)
    # Simula JWT com cid=A (refresh embute selected atual)
    refreshed = await client.post(
        "/api/v1/auth/refresh",
        json={"refreshToken": login.json()["refreshToken"]},
    )
    assert refreshed.status_code == 200
    headers = {"Authorization": f"Bearer {refreshed.json()['accessToken']}"}

    # Troca para B sem novo access token (cid no JWT permanece A)
    sel = await client.post(f"/api/v1/characters/{cid_b}/select", headers=headers)
    assert sel.status_code == 200

    issued = await client.post("/api/v1/game/tickets", headers=headers)
    assert issued.status_code == 201
    ticket = issued.json()["ticket"]

    consume = await client.post(
        "/internal/v1/game/tickets/consume",
        headers={"X-Service-Key": "test-service-key"},
        json={"ticket": ticket, "serverId": "skyrp-local-1"},
    )
    assert consume.status_code == 200
    assert consume.json()["characterId"] == cid_b
