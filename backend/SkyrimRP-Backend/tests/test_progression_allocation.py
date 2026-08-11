"""Testes de alocação pós-level-up (skills / perks / vitais)."""

from __future__ import annotations

from uuid import UUID

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.progression.allocation import (
    SKILL_POINTS_PER_LEVEL,
    VITAL_BONUS_AMOUNT,
    AllocationState,
    apply_level_rewards,
    validate_skill_spend,
    validate_vital_choice,
)
from app.domain.progression.enums import XpSource
from app.models import AccountStatus, CharacterStatus
from app.models.progression import CharacterProgressionRow
from app.core.ids import new_uuid7
from app.models import Account, Character
from app.security.password import PasswordService
from app.services.progression.allocation_service import AllocationService
from app.services.progression.experience_service import ExperienceService


def test_apply_level_rewards_grants_expected_points():
    base = AllocationState()
    gained = apply_level_rewards(2, base)
    assert gained.unspent_skill_points == 2 * SKILL_POINTS_PER_LEVEL
    assert gained.unspent_perk_points == 2
    assert gained.unspent_vital_choices == 2


def test_clawback_only_unspent():
    state = AllocationState(
        unspent_skill_points=2,
        unspent_perk_points=1,
        unspent_vital_choices=0,
        health_bonus=10,
        skills={"OneHanded": 3},
    )
    down = apply_level_rewards(-1, state)
    assert down.unspent_skill_points == 0
    assert down.unspent_perk_points == 0
    assert down.health_bonus == 10
    assert down.skills == {"OneHanded": 3}


def test_validate_skill_spend_and_vital():
    state = AllocationState(unspent_skill_points=3, unspent_vital_choices=1)
    new_state, spent = validate_skill_spend(state, {"OneHanded": 2, "HeavyArmor": 1})
    assert spent == 3
    assert new_state.unspent_skill_points == 0
    assert new_state.skills == {"OneHanded": 2, "HeavyArmor": 1}

    after_vital = validate_vital_choice(new_state, "Health")
    assert after_vital.unspent_vital_choices == 0
    assert after_vital.health_bonus == VITAL_BONUS_AMOUNT


@pytest.mark.asyncio
async def test_level_up_grants_allocation_points(db_session: AsyncSession, redis_client):
    account = Account(
        id=new_uuid7(),
        username="alloc_u",
        email="alloc_u@example.com",
        password_hash=PasswordService().hash_password("senha-segura-10"),
        status=AccountStatus.active,
    )
    db_session.add(account)
    await db_session.flush()
    character = Character(
        id=new_uuid7(),
        account_id=account.id,
        slot_number=1,
        name="AllocHero",
        status=CharacterStatus.active,
    )
    db_session.add(character)
    await db_session.commit()

    svc = ExperienceService(db_session, redis_client)
    result = await svc.add_xp(character.id, 1000, XpSource.QUEST, idempotency_key="alloc-q1", reason="lvl2")
    assert result.level_up and result.levels_gained == 1
    assert "SKILL_POINTS_GRANTED" in result.events

    row = await db_session.get(CharacterProgressionRow, character.id)
    assert row is not None
    assert row.unspent_skill_points == 3
    assert row.unspent_perk_points == 1
    assert row.unspent_vital_choices == 1


@pytest.mark.asyncio
async def test_allocate_skills_and_vital_http(client: AsyncClient, db_session: AsyncSession):
    reg = await client.post(
        "/api/v1/auth/register",
        json={"username": "alloc_http", "email": "alloc_http@example.com", "password": "senha-segura-10"},
    )
    assert reg.status_code == 201, reg.text
    login = await client.post("/api/v1/auth/login", json={"login": "alloc_http", "password": "senha-segura-10"})
    token = login.json()["accessToken"]
    ch = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {token}"},
        json={"name": "AllocPlayer", "slotNumber": 1},
    )
    cid = UUID(ch.json()["id"])

    # concede nível 2 via serviço
    svc = ExperienceService(db_session)
    await svc.add_xp(cid, 1000, XpSource.ADMIN, idempotency_key="http-lvl", reason="test")
    await db_session.commit()

    skills = await client.post(
        f"/api/v1/characters/{cid}/progression/allocate/skills",
        headers={"Authorization": f"Bearer {token}"},
        json={"allocations": {"OneHanded": 2, "Block": 1}},
    )
    assert skills.status_code == 200, skills.text
    body = skills.json()
    assert body["allocation"]["unspentSkillPoints"] == 0
    assert body["allocation"]["skills"]["OneHanded"] == 2
    assert body["allocation"]["skills"]["Block"] == 1

    vital = await client.post(
        f"/api/v1/characters/{cid}/progression/allocate/vital",
        headers={"Authorization": f"Bearer {token}"},
        json={"vital": "Stamina"},
    )
    assert vital.status_code == 200, vital.text
    assert vital.json()["allocation"]["staminaBonus"] == VITAL_BONUS_AMOUNT
    assert vital.json()["allocation"]["unspentVitalChoices"] == 0

    prog = await client.get(
        f"/api/v1/characters/{cid}/progression",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert prog.status_code == 200
    assert prog.json()["allocation"]["unspentPerkPoints"] == 1
    assert prog.json()["level"] == 2


@pytest.mark.asyncio
async def test_allocate_rejects_insufficient_points(db_session: AsyncSession, redis_client):
    account = Account(
        id=new_uuid7(),
        username="alloc_fail",
        email="alloc_fail@example.com",
        password_hash=PasswordService().hash_password("senha-segura-10"),
        status=AccountStatus.active,
    )
    db_session.add(account)
    await db_session.flush()
    character = Character(
        id=new_uuid7(),
        account_id=account.id,
        slot_number=1,
        name="AllocFail",
        status=CharacterStatus.active,
    )
    db_session.add(character)
    await db_session.commit()

    exp = ExperienceService(db_session, redis_client)
    await exp.ensure_progression(character.id)
    alloc = AllocationService(db_session, redis_client, experience=exp)
    with pytest.raises(Exception) as exc:
        await alloc.allocate_skills(character.id, {"OneHanded": 1})
    assert getattr(exc.value, "status_code", None) == 422
