import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_public_server_status_from_heartbeat(client: AsyncClient, redis_client):
    sid = "skyrp-local-1"
    await redis_client.set(f"heartbeat:server:{sid}", "1", ex=30)
    await redis_client.set(f"presence:server:{sid}:online", "7", ex=30)
    await redis_client.set(f"presence:server:{sid}:maxPlayers", "100", ex=30)
    await redis_client.set(f"presence:server:{sid}:name", "Crows RP", ex=30)

    resp = await client.get("/api/v1/server/status")
    assert resp.status_code == 200
    data = resp.json()
    assert data["serverId"] == sid
    assert data["online"] is True
    assert data["players"] == 7
    assert data["maxPlayers"] == 100
    assert data["name"] == "Crows RP"


@pytest.mark.asyncio
async def test_public_server_status_offline_without_heartbeat(client: AsyncClient):
    resp = await client.get("/api/v1/server/status")
    assert resp.status_code == 200
    data = resp.json()
    assert data["online"] is False
    assert data["players"] is None
