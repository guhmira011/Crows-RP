"""Testes Combat XP — recompensas por mob + kill autoritativo."""

from __future__ import annotations

from uuid import UUID

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ids import new_uuid7
from app.models import Account, Character
from app.models.combat import CombatXpRewardRow, DUNGEON_COMBAT_XP_REWARDS
from app.services.combat.combat_service import CombatService, is_dungeon_kill
from app.services.progression.experience_service import ExperienceService
from app.models.progression import CharacterProgressionRow


async def _register_login(client: AsyncClient, username: str, email: str, password: str = "senha-segura-10"):
    r = await client.post(
        "/api/v1/auth/register",
        json={"username": username, "email": email, "password": password},
    )
    assert r.status_code == 201, r.text
    login = await client.post("/api/v1/auth/login", json={"login": username, "password": password})
    assert login.status_code == 200, login.text
    return login.json()


async def _create_character(client: AsyncClient, token: str, name: str) -> UUID:
    ch = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {token}"},
        json={"name": name, "slotNumber": 1},
    )
    assert ch.status_code == 201, ch.text
    return UUID(ch.json()["id"])


@pytest.mark.asyncio
async def test_combat_xp_formula(db_session: AsyncSession, redis_client):
    combat = CombatService(db_session, redis_client)
    await combat.ensure_rewards_seeded()
    wolf = await combat.get_reward("wolf")
    assert wolf is not None
    # level 1 → base; level 3 → base + 2*per
    assert combat.calculate_xp(base_xp=wolf.base_xp, xp_per_level=wolf.xp_per_level, monster_level=1) == 40
    assert combat.calculate_xp(base_xp=wolf.base_xp, xp_per_level=wolf.xp_per_level, monster_level=3) == 56


@pytest.mark.asyncio
async def test_register_spawn_and_kill_awards_xp(
    client: AsyncClient, db_session: AsyncSession, redis_client
):
    tok = await _register_login(client, "kill_u", "kill_u@example.com")
    cid = await _create_character(client, tok["accessToken"], "KillHero")

    spawn = await client.post(
        "/internal/v1/game/combat/spawn",
        headers={"X-Service-Key": "test-service-key"},
        json={
            "spawnId": "dungeon:test_wolf:anchor:g1",
            "templateId": "wolf",
            "level": 2,
            "encounterId": "dungeon_preset:wildlife:d0:tNORMAL",
            "zoneId": "whiterun_plains_01",
        },
    )
    assert spawn.status_code == 200, spawn.text

    kill = await client.post(
        "/internal/v1/game/combat/kill",
        headers={"X-Service-Key": "test-service-key"},
        json={
            "spawnId": "dungeon:test_wolf:anchor:g1",
            "killerCharacterId": str(cid),
            "encounterId": "dungeon_preset:wildlife:d0:tNORMAL",
        },
    )
    assert kill.status_code == 200, kill.text
    body = kill.json()
    assert body["awarded"] is True
    assert body["amount"] == 48  # 40 + 8
    assert body["templateId"] == "wolf"
    assert body["newXp"] == 48

    # replay idempotente
    kill2 = await client.post(
        "/internal/v1/game/combat/kill",
        headers={"X-Service-Key": "test-service-key"},
        json={
            "spawnId": "dungeon:test_wolf:anchor:g1",
            "killerCharacterId": str(cid),
            "templateId": "wolf",
            "monsterLevel": 2,
        },
    )
    assert kill2.status_code == 200
    assert kill2.json()["idempotentReplay"] is True
    assert kill2.json()["newXp"] == 48

    row = await db_session.get(CharacterProgressionRow, cid)
    assert row is not None and int(row.xp) == 48


@pytest.mark.asyncio
async def test_kill_ignores_client_amount_field(
    client: AsyncClient, db_session: AsyncSession
):
    """Schema não aceita amount — XP vem só da tabela."""
    tok = await _register_login(client, "amt_u", "amt_u@example.com")
    cid = await _create_character(client, tok["accessToken"], "AmtHero")
    await client.post(
        "/internal/v1/game/combat/spawn",
        headers={"X-Service-Key": "test-service-key"},
        json={"spawnId": "dungeon:test_skeever:anchor:g1", "templateId": "skeever", "level": 1},
    )
    # amount no body é ignorado pelo pydantic (campo extra)
    kill = await client.post(
        "/internal/v1/game/combat/kill",
        headers={"X-Service-Key": "test-service-key"},
        json={
            "spawnId": "dungeon:test_skeever:anchor:g1",
            "killerCharacterId": str(cid),
            "amount": 999999,
        },
    )
    assert kill.status_code == 200, kill.text
    assert kill.json()["amount"] == 25  # skeever base


@pytest.mark.asyncio
async def test_unknown_template_rejected(client: AsyncClient):
    r = await client.post(
        "/internal/v1/game/combat/spawn",
        headers={"X-Service-Key": "test-service-key"},
        json={"spawnId": "mon_x", "templateId": "dragon_ancient", "level": 50},
    )
    assert r.status_code == 404


@pytest.mark.asyncio
async def test_open_world_kill_ignored(client: AsyncClient, db_session: AsyncSession):
    tok = await _register_login(client, "ow_u", "ow_u@example.com")
    cid = await _create_character(client, tok["accessToken"], "OwHero")
    await client.post(
        "/internal/v1/game/combat/spawn",
        headers={"X-Service-Key": "test-service-key"},
        json={
            "spawnId": "mon_test_wolf_ow",
            "templateId": "wolf",
            "level": 1,
            "encounterId": "enc_open_1",
        },
    )
    kill = await client.post(
        "/internal/v1/game/combat/kill",
        headers={"X-Service-Key": "test-service-key"},
        json={
            "spawnId": "mon_test_wolf_ow",
            "killerCharacterId": str(cid),
            "encounterId": "enc_open_1",
        },
    )
    assert kill.status_code == 200, kill.text
    body = kill.json()
    assert body["awarded"] is False
    assert body["amount"] == 0
    assert body["reason"] == "open_world_ignored"
    row = await db_session.get(CharacterProgressionRow, cid)
    assert row is None or int(row.xp) == 0


@pytest.mark.asyncio
async def test_dungeon_atronach_awards_catalog_xp(client: AsyncClient, db_session: AsyncSession):
    tok = await _register_login(client, "atr_u", "atr_u@example.com")
    cid = await _create_character(client, tok["accessToken"], "AtrHero")
    spawn = await client.post(
        "/internal/v1/game/combat/spawn",
        headers={"X-Service-Key": "test-service-key"},
        json={
            "spawnId": "dungeon:halted_stream:anchor:g1",
            "templateId": "atronach_flame",
            "level": 1,
            "encounterId": "dungeon_preset:daedric:d0:tNORMAL",
        },
    )
    assert spawn.status_code == 200, spawn.text
    kill = await client.post(
        "/internal/v1/game/combat/kill",
        headers={"X-Service-Key": "test-service-key"},
        json={
            "spawnId": "dungeon:halted_stream:anchor:g1",
            "killerCharacterId": str(cid),
            "templateId": "atronach_flame",
            "encounterId": "dungeon_preset:daedric:d0:tNORMAL",
        },
    )
    assert kill.status_code == 200, kill.text
    body = kill.json()
    assert body["awarded"] is True
    assert body["amount"] == 80
    assert body["templateId"] == "atronach_flame"


def test_is_dungeon_kill():
    assert is_dungeon_kill("dungeon:halted:ref:g1", None) is True
    assert is_dungeon_kill("mon_wolf_1", "dungeon_preset:daedric:d0:tNORMAL") is True
    assert is_dungeon_kill("mon_wolf_1", "enc_1") is False
    assert is_dungeon_kill("vanilla:10ebaf:skyrim.esm:g1", None) is False


@pytest.mark.asyncio
async def test_seeded_rewards_match_templates(db_session: AsyncSession):
    combat = CombatService(db_session, None)
    rewards = await combat.list_rewards()
    ids = {r.template_id for r in rewards}
    expected = {tid for tid, _name, _xp, _per in DUNGEON_COMBAT_XP_REWARDS}
    assert expected.issubset(ids)
    spider = next(r for r in rewards if r.template_id == "spider")
    assert spider.base_xp == 45
    assert spider.xp_per_level == 8
    flame = next(r for r in rewards if r.template_id == "atronach_flame")
    assert flame.base_xp == 80
    assert flame.xp_per_level == 12
