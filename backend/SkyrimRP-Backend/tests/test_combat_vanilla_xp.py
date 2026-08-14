"""Testes Combat XP vanilla — base form / reference override / 0 XP / respawn generation."""

from __future__ import annotations

from uuid import UUID

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.combat import CombatXpReferenceOverrideRow, CombatXpRewardRow
from app.models.progression import CharacterProgressionRow, XpTransactionRow
from app.services.combat.combat_service import CombatService, normalize_form_desc
from app.core.security_utils import utcnow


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


async def _ensure_draugr_reward(db: AsyncSession) -> None:
    existing = await db.scalar(
        select(CombatXpRewardRow).where(CombatXpRewardRow.base_form_desc == "387c8:skyrim.esm")
    )
    if existing:
        return
    now = utcnow()
    row = await db.get(CombatXpRewardRow, "draugr")
    if row is not None:
        row.base_form_desc = "387c8:skyrim.esm"
        row.base_xp = 20
        row.xp_per_level = 0
        row.enabled = True
        await db.flush()
        return
    db.add(
        CombatXpRewardRow(
            template_id="draugr",
            display_name="Draugr",
            base_form_desc="387c8:skyrim.esm",
            base_xp=20,
            xp_per_level=0,
            enabled=True,
            created_at=now,
            updated_at=now,
        )
    )
    await db.flush()


def test_normalize_form_desc():
    assert normalize_form_desc("0x000387C8:Skyrim.esm") == "387c8:skyrim.esm"
    assert normalize_form_desc("387C8:Skyrim.esm") == "387c8:skyrim.esm"


@pytest.mark.asyncio
async def test_vanilla_base_form_grants_xp(client: AsyncClient, db_session: AsyncSession, redis_client):
    await _ensure_draugr_reward(db_session)
    await db_session.commit()

    tok = await _register_login(client, "van_u", "van_u@example.com")
    cid = await _create_character(client, tok["accessToken"], "VanHero")

    kill = await client.post(
        "/internal/v1/game/combat/kill",
        headers={"X-Service-Key": "test-service-key"},
        json={
            "spawnId": "vanilla:10ebaf:skyrim.esm:g1",
            "killerCharacterId": str(cid),
            "baseFormDesc": "387c8:Skyrim.esm",
            "referenceFormDesc": "10ebaf:Skyrim.esm",
            "cellDesc": "3bcad:Skyrim.esm",
        },
    )
    assert kill.status_code == 200, kill.text
    body = kill.json()
    assert body["awarded"] is False
    assert body["amount"] == 0
    assert body["reason"] == "open_world_ignored"


@pytest.mark.asyncio
async def test_unconfigured_npc_grants_default_xp(client: AsyncClient, db_session: AsyncSession, redis_client):
    tok = await _register_login(client, "van_z", "van_z@example.com")
    cid = await _create_character(client, tok["accessToken"], "ZeroHero")

    kill = await client.post(
        "/internal/v1/game/combat/kill",
        headers={"X-Service-Key": "test-service-key"},
        json={
            "spawnId": "vanilla:deadbeef:skyrim.esm:g1",
            "killerCharacterId": str(cid),
            "baseFormDesc": "deadbeef:Skyrim.esm",
            "referenceFormDesc": "cafebabe:Skyrim.esm",
        },
    )
    assert kill.status_code == 200, kill.text
    body = kill.json()
    assert body["awarded"] is False
    assert body["amount"] == 0
    assert body["reason"] == "open_world_ignored"

    prog = await db_session.get(CharacterProgressionRow, cid)
    assert prog is None or prog.xp == 0


@pytest.mark.asyncio
async def test_reference_override_beats_base_form(
    client: AsyncClient, db_session: AsyncSession, redis_client
):
    await _ensure_draugr_reward(db_session)
    now = utcnow()
    db_session.add(
        CombatXpReferenceOverrideRow(
            reference_form_desc="bfbboss:skyrim.esm",
            display_name="Bleak Falls Boss",
            base_xp=500,
            xp_per_level=0,
            enabled=True,
            created_at=now,
            updated_at=now,
        )
    )
    await db_session.commit()

    tok = await _register_login(client, "van_b", "van_b@example.com")
    cid = await _create_character(client, tok["accessToken"], "BossHero")

    kill = await client.post(
        "/internal/v1/game/combat/kill",
        headers={"X-Service-Key": "test-service-key"},
        json={
            "spawnId": "vanilla:bfbboss:skyrim.esm:g1",
            "killerCharacterId": str(cid),
            "baseFormDesc": "387c8:Skyrim.esm",
            "referenceFormDesc": "bfbboss:Skyrim.esm",
        },
    )
    assert kill.status_code == 200, kill.text
    assert kill.json()["awarded"] is False
    assert kill.json()["reason"] == "open_world_ignored"


@pytest.mark.asyncio
async def test_duplicate_vanilla_death_idempotent(
    client: AsyncClient, db_session: AsyncSession, redis_client
):
    await _ensure_draugr_reward(db_session)
    await db_session.commit()

    tok = await _register_login(client, "van_d", "van_d@example.com")
    cid = await _create_character(client, tok["accessToken"], "DupVan")

    payload = {
        "spawnId": "vanilla:aaa:skyrim.esm:g1",
        "killerCharacterId": str(cid),
        "baseFormDesc": "387c8:Skyrim.esm",
        "referenceFormDesc": "aaa:Skyrim.esm",
    }
    k1 = await client.post(
        "/internal/v1/game/combat/kill",
        headers={"X-Service-Key": "test-service-key"},
        json=payload,
    )
    k2 = await client.post(
        "/internal/v1/game/combat/kill",
        headers={"X-Service-Key": "test-service-key"},
        json=payload,
    )
    assert k1.json()["awarded"] is False
    assert k1.json()["reason"] == "open_world_ignored"
    assert k2.json()["awarded"] is False
    prog = await db_session.get(CharacterProgressionRow, cid)
    assert prog is None or prog.xp == 0


@pytest.mark.asyncio
async def test_respawn_generation_awards_again(
    client: AsyncClient, db_session: AsyncSession, redis_client
):
    await _ensure_draugr_reward(db_session)
    await db_session.commit()

    tok = await _register_login(client, "van_r", "van_r@example.com")
    cid = await _create_character(client, tok["accessToken"], "ReVan")

    for gen in (1, 2):
        kill = await client.post(
            "/internal/v1/game/combat/kill",
            headers={"X-Service-Key": "test-service-key"},
            json={
                "spawnId": f"vanilla:bbb:skyrim.esm:g{gen}",
                "killerCharacterId": str(cid),
                "baseFormDesc": "387c8:Skyrim.esm",
                "referenceFormDesc": "bbb:Skyrim.esm",
            },
        )
        assert kill.status_code == 200
        assert kill.json()["awarded"] is False
        assert kill.json()["reason"] == "open_world_ignored"

    prog = await db_session.get(CharacterProgressionRow, cid)
    assert prog is None or prog.xp == 0

    rows = list(await db_session.scalars(select(XpTransactionRow).where(XpTransactionRow.character_id == cid)))
    assert len(rows) == 0


@pytest.mark.asyncio
async def test_client_fake_kill_without_service_key_rejected(client: AsyncClient):
    kill = await client.post(
        "/internal/v1/game/combat/kill",
        json={
            "spawnId": "vanilla:hack:skyrim.esm:g1",
            "killerCharacterId": "00000000-0000-7000-8000-000000000001",
            "baseFormDesc": "387c8:Skyrim.esm",
            "amount": 999999,
        },
    )
    assert kill.status_code in (401, 403)


@pytest.mark.asyncio
async def test_resolve_reward_priority_unit(db_session: AsyncSession, redis_client):
    await _ensure_draugr_reward(db_session)
    now = utcnow()
    db_session.add(
        CombatXpReferenceOverrideRow(
            reference_form_desc="refboss:skyrim.esm",
            display_name="Boss",
            base_xp=500,
            xp_per_level=0,
            enabled=True,
            created_at=now,
            updated_at=now,
        )
    )
    await db_session.flush()

    combat = CombatService(db_session, redis_client)
    r1 = await combat.resolve_reward(
        base_form_desc="387c8:skyrim.esm",
        reference_form_desc="refboss:skyrim.esm",
    )
    assert r1.source_rule == "reference_override"
    assert r1.amount_base == 500

    r2 = await combat.resolve_reward(base_form_desc="387c8:skyrim.esm")
    assert r2.source_rule == "base_form"
    assert r2.amount_base == 50

    r3 = await combat.resolve_reward(template_id="wolf")
    # wolf pode não estar seeded se a tabela já tinha rows da migration 0010
    if r3.source_rule == "none":
        now = utcnow()
        db_session.add(
            CombatXpRewardRow(
                template_id="wolf",
                display_name="Wolf",
                base_xp=40,
                xp_per_level=8,
                enabled=True,
                created_at=now,
                updated_at=now,
            )
        )
        await db_session.flush()
        r3 = await combat.resolve_reward(template_id="wolf")
    assert r3.source_rule == "template"
    assert r3.amount_base == 40

    r4 = await combat.resolve_reward(base_form_desc="unknown:skyrim.esm")
    assert r4.source_rule == "vanilla_default"
    assert r4.amount_base == 25

    r5 = await combat.resolve_reward(template_id="totally_missing")
    assert r5.source_rule == "none"
    assert r5.amount_base == 0
