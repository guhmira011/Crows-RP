"""Testes do Progression Service — XP / Crows Level autoritativo."""

from __future__ import annotations

import asyncio
from uuid import UUID

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ids import new_uuid7
from app.domain.permissions import RoleCodes
from app.domain.progression.enums import XpSource
from app.domain.progression.rules import (
    build_default_level_table,
    calculate_level,
    get_next_level_progression,
    xp_for_level,
)
from app.models import Account, AccountRole, Character, Role
from app.models.progression import CharacterProgressionRow, XpTransactionRow
from app.services.progression.cache import ProgressionCache, cache_key
from app.services.progression.experience_service import ExperienceService
from app.services.progression.lock import ProgressionDistributedLock, ProgressionLockError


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
    from app.core.security_utils import utcnow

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


async def _invalidate_admin(db: AsyncSession, redis_client, username: str) -> None:
    from app.core.config import get_settings
    from app.services.authorization import AuthorizationService

    admin = await db.scalar(select(Account).where(Account.username == username))
    assert admin
    await AuthorizationService(db, redis_client, get_settings()).invalidate_cache(admin.id)


async def _create_character(client: AsyncClient, token: str, name: str, slot: int = 1) -> UUID:
    ch = await client.post(
        "/api/v1/characters",
        headers={"Authorization": f"Bearer {token}"},
        json={"name": name, "slotNumber": slot},
    )
    assert ch.status_code == 201, ch.text
    return UUID(ch.json()["id"])


# --- rules ---


def test_calculate_level_boundaries():
    table = build_default_level_table(10)
    assert calculate_level(0, table) == 1
    assert calculate_level(999, table) == 1
    assert calculate_level(1000, table) == 2
    assert calculate_level(2499, table) == 2
    assert calculate_level(2500, table) == 3
    assert calculate_level(xp_for_level(10, table), table) == 10
    assert calculate_level(10**12, table) == 10  # max configured


def test_get_next_level_progression_shape():
    table = build_default_level_table(20)
    snap = get_next_level_progression(48350, table)
    assert snap.level == calculate_level(48350, table)
    assert snap.xp == 48350
    assert snap.current_level_xp == xp_for_level(snap.level, table)
    if not snap.is_max_level:
        assert snap.next_level_xp == xp_for_level(snap.level + 1, table)
        assert snap.xp_into_level == snap.xp - snap.current_level_xp
        assert snap.xp_required_for_next == snap.next_level_xp - snap.current_level_xp


# --- service ---


@pytest.mark.asyncio
async def test_new_character_starts_level_1(client: AsyncClient, db_session: AsyncSession):
    tok = await _register_login(client, "prog_new", "prog_new@example.com")
    cid = await _create_character(client, tok["accessToken"], "ProgNewbie")
    row = await db_session.get(CharacterProgressionRow, cid)
    assert row is not None
    assert row.xp == 0
    assert row.level == 1


@pytest.mark.asyncio
async def test_add_xp_and_multi_level(db_session: AsyncSession, redis_client):
    from app.models import AccountStatus, CharacterStatus
    from app.security.password import PasswordService

    account = Account(
        id=new_uuid7(),
        username="xp_u",
        email="xp_u@example.com",
        password_hash=PasswordService().hash_password("senha-segura-10"),
        status=AccountStatus.active,
    )
    db_session.add(account)
    await db_session.flush()
    character = Character(
        id=new_uuid7(),
        account_id=account.id,
        slot_number=1,
        name="XpHero",
        status=CharacterStatus.active,
    )
    db_session.add(character)
    await db_session.commit()

    svc = ExperienceService(db_session, redis_client)
    r1 = await svc.add_xp(character.id, 500, XpSource.QUEST, idempotency_key="q1", reason="quest a")
    assert r1.new_xp == 500 and r1.new_level == 1 and not r1.level_up

    r2 = await svc.add_xp(character.id, 600, XpSource.QUEST, idempotency_key="q2", reason="quest b")
    assert r2.new_xp == 1100 and r2.new_level == 2 and r2.level_up and r2.levels_gained == 1

    # atravessa vários níveis (level 1 → 5: precisa 7000)
    r3 = await svc.add_xp(character.id, 7000, XpSource.EVENT, idempotency_key="e1", reason="event")
    assert r3.new_xp == 8100
    assert r3.new_level == 5
    assert r3.levels_gained == 3
    assert r3.level_up
    await db_session.commit()


@pytest.mark.asyncio
async def test_idempotency_same_key_twice(db_session: AsyncSession, redis_client):
    from app.models import AccountStatus, CharacterStatus
    from app.security.password import PasswordService

    account = Account(
        id=new_uuid7(),
        username="idem_u",
        email="idem_u@example.com",
        password_hash=PasswordService().hash_password("senha-segura-10"),
        status=AccountStatus.active,
    )
    db_session.add(account)
    await db_session.flush()
    character = Character(
        id=new_uuid7(),
        account_id=account.id,
        slot_number=1,
        name="IdemHero",
        status=CharacterStatus.active,
    )
    db_session.add(character)
    await db_session.commit()

    svc = ExperienceService(db_session, redis_client)
    a = await svc.add_xp(character.id, 1000, XpSource.COMBAT, idempotency_key="COMBAT:spawn_1:DEATH")
    b = await svc.add_xp(character.id, 1000, XpSource.COMBAT, idempotency_key="COMBAT:spawn_1:DEATH")
    assert a.idempotent_replay is False
    assert b.idempotent_replay is True
    assert a.new_xp == b.new_xp == 1000
    count = await db_session.scalar(
        select(XpTransactionRow).where(XpTransactionRow.character_id == character.id)
    )
    rows = list(
        await db_session.scalars(select(XpTransactionRow).where(XpTransactionRow.character_id == character.id))
    )
    assert len(rows) == 1
    await db_session.commit()


@pytest.mark.asyncio
async def test_concurrent_xp_serialized(db_session: AsyncSession, redis_client):
    from app.models import AccountStatus, CharacterStatus
    from app.security.password import PasswordService

    account = Account(
        id=new_uuid7(),
        username="conc_xp",
        email="conc_xp@example.com",
        password_hash=PasswordService().hash_password("senha-segura-10"),
        status=AccountStatus.active,
    )
    db_session.add(account)
    await db_session.flush()
    character = Character(
        id=new_uuid7(),
        account_id=account.id,
        slot_number=1,
        name="ConcXpHero",
        status=CharacterStatus.active,
    )
    db_session.add(character)
    await db_session.commit()

    lock = ProgressionDistributedLock(redis_client, acquire_timeout_seconds=0.4, ttl_seconds=5)
    h = await lock.acquire(character.id)

    async def try_second():
        with pytest.raises(ProgressionLockError):
            await ProgressionDistributedLock(redis_client, acquire_timeout_seconds=0.3, ttl_seconds=5).acquire(
                character.id
            )

    await try_second()
    await lock.release(h)

    svc = ExperienceService(db_session, redis_client)
    r1 = await svc.add_xp(character.id, 100, XpSource.SYSTEM, idempotency_key="c1")
    r2 = await svc.add_xp(character.id, 100, XpSource.SYSTEM, idempotency_key="c2")
    assert r1.new_xp + 100 == r2.new_xp or r2.new_xp == 200
    row = await db_session.get(CharacterProgressionRow, character.id)
    assert row is not None and int(row.xp) == 200
    await db_session.commit()


@pytest.mark.asyncio
async def test_remove_xp_level_down_and_floor(db_session: AsyncSession, redis_client):
    from app.models import AccountStatus, CharacterStatus
    from app.security.password import PasswordService

    account = Account(
        id=new_uuid7(),
        username="rm_xp",
        email="rm_xp@example.com",
        password_hash=PasswordService().hash_password("senha-segura-10"),
        status=AccountStatus.active,
    )
    db_session.add(account)
    await db_session.flush()
    character = Character(
        id=new_uuid7(),
        account_id=account.id,
        slot_number=1,
        name="RmXpHero",
        status=CharacterStatus.active,
    )
    db_session.add(character)
    await db_session.commit()

    svc = ExperienceService(db_session, redis_client)
    await svc.add_xp(character.id, 7000, XpSource.ADMIN, idempotency_key="grant-7k", allow_negative=False)
    down = await svc.remove_xp(character.id, 5000, reason="punish", idempotency_key="rm-5k")
    assert down.new_xp == 2000
    assert down.new_level == 2
    assert down.level_down
    floor = await svc.remove_xp(character.id, 999999, reason="wipe", idempotency_key="rm-wipe")
    assert floor.new_xp == 0
    assert floor.new_level == 1
    await db_session.commit()


@pytest.mark.asyncio
async def test_set_level_converts_to_xp(db_session: AsyncSession, redis_client):
    from app.models import AccountStatus, CharacterStatus
    from app.security.password import PasswordService

    account = Account(
        id=new_uuid7(),
        username="set_lv",
        email="set_lv@example.com",
        password_hash=PasswordService().hash_password("senha-segura-10"),
        status=AccountStatus.active,
    )
    db_session.add(account)
    await db_session.flush()
    character = Character(
        id=new_uuid7(),
        account_id=account.id,
        slot_number=1,
        name="SetLvHero",
        status=CharacterStatus.active,
    )
    db_session.add(character)
    await db_session.commit()

    svc = ExperienceService(db_session, redis_client)
    table = await svc.ensure_level_table()
    result = await svc.set_level(character.id, 25, reason="admin fix", idempotency_key="set-25")
    assert result.new_level == 25
    assert result.new_xp == xp_for_level(25, table)
    await db_session.commit()


@pytest.mark.asyncio
async def test_award_combat_xp_idempotent(db_session: AsyncSession, redis_client):
    from app.models import AccountStatus, CharacterStatus
    from app.security.password import PasswordService

    account = Account(
        id=new_uuid7(),
        username="combat_u",
        email="combat_u@example.com",
        password_hash=PasswordService().hash_password("senha-segura-10"),
        status=AccountStatus.active,
    )
    db_session.add(account)
    await db_session.flush()
    character = Character(
        id=new_uuid7(),
        account_id=account.id,
        slot_number=1,
        name="CombatHero",
        status=CharacterStatus.active,
    )
    db_session.add(character)
    await db_session.commit()

    svc = ExperienceService(db_session, redis_client)
    a = await svc.award_combat_xp(character.id, victim_spawn_id="spawn_99", victim_type="draugr", amount=250)
    b = await svc.award_combat_xp(character.id, victim_spawn_id="spawn_99", victim_type="draugr", amount=250)
    assert a.new_xp == 250
    assert b.idempotent_replay
    assert b.new_xp == 250
    await db_session.commit()


# --- API / RBAC / ownership ---


@pytest.mark.asyncio
async def test_player_can_read_own_progression(client: AsyncClient):
    tok = await _register_login(client, "own_p", "own_p@example.com")
    cid = await _create_character(client, tok["accessToken"], "OwnProg")
    r = await client.get(
        f"/api/v1/characters/{cid}/progression",
        headers={"Authorization": f"Bearer {tok['accessToken']}"},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["level"] == 1
    assert body["xp"] == 0
    assert body["characterId"] == str(cid)


@pytest.mark.asyncio
async def test_player_cannot_read_other_progression(client: AsyncClient):
    a = await _register_login(client, "own_a", "own_a@example.com")
    b = await _register_login(client, "own_b", "own_b@example.com")
    cid_a = await _create_character(client, a["accessToken"], "HeroA")
    r = await client.get(
        f"/api/v1/characters/{cid_a}/progression",
        headers={"Authorization": f"Bearer {b['accessToken']}"},
    )
    assert r.status_code == 404


@pytest.mark.asyncio
async def test_player_cannot_grant_xp(client: AsyncClient):
    tok = await _register_login(client, "no_grant", "no_grant@example.com")
    cid = await _create_character(client, tok["accessToken"], "NoGrant")
    r = await client.post(
        f"/api/v1/admin/characters/{cid}/xp",
        headers={"Authorization": f"Bearer {tok['accessToken']}"},
        json={"amount": 999999, "reason": "cheat"},
    )
    assert r.status_code == 403


@pytest.mark.asyncio
async def test_admin_without_perm_cannot_grant(client: AsyncClient, db_session: AsyncSession, redis_client):
    """MODERATOR não tem progression.xp.grant."""
    tok = await _register_login(client, "mod_xp", "mod_xp@example.com")
    await _promote(db_session, "mod_xp", RoleCodes.MODERATOR)
    await _invalidate_admin(db_session, redis_client, "mod_xp")
    # re-login para cache fresco via invalidate
    login = await client.post("/api/v1/auth/login", json={"login": "mod_xp", "password": "senha-segura-10"})
    token = login.json()["accessToken"]
    user = await _register_login(client, "tgt_xp", "tgt_xp@example.com")
    cid = await _create_character(client, user["accessToken"], "TgtXp")
    r = await client.post(
        f"/api/v1/admin/characters/{cid}/xp",
        headers={"Authorization": f"Bearer {token}"},
        json={"amount": 100, "reason": "nope"},
    )
    assert r.status_code == 403


@pytest.mark.asyncio
async def test_admin_can_grant_remove_set_and_history(
    client: AsyncClient, db_session: AsyncSession, redis_client
):
    admin_tok = await _register_login(client, "adm_xp", "adm_xp@example.com")
    await _promote(db_session, "adm_xp", RoleCodes.ADMIN)
    await _invalidate_admin(db_session, redis_client, "adm_xp")
    login = await client.post("/api/v1/auth/login", json={"login": "adm_xp", "password": "senha-segura-10"})
    token = login.json()["accessToken"]

    user = await _register_login(client, "ply_xp", "ply_xp@example.com")
    cid = await _create_character(client, user["accessToken"], "PlyXp")

    grant = await client.post(
        f"/api/v1/admin/characters/{cid}/xp",
        headers={"Authorization": f"Bearer {token}"},
        json={"amount": 2500, "reason": "Evento RP", "idempotencyKey": "admin-g1"},
    )
    assert grant.status_code == 200, grant.text
    g = grant.json()
    assert g["newLevel"] == 3
    assert g["levelUp"] is True

    hist = await client.get(
        f"/api/v1/admin/characters/{cid}/progression/history",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert hist.status_code == 200, hist.text
    assert len(hist.json()["items"]) >= 1

    rem = await client.post(
        f"/api/v1/admin/characters/{cid}/xp/remove",
        headers={"Authorization": f"Bearer {token}"},
        json={"amount": 500, "reason": "ajuste"},
    )
    assert rem.status_code == 200, rem.text

    lvl = await client.post(
        f"/api/v1/admin/characters/{cid}/level",
        headers={"Authorization": f"Bearer {token}"},
        json={"level": 10, "reason": "Correção administrativa"},
    )
    assert lvl.status_code == 200, lvl.text
    assert lvl.json()["newLevel"] == 10

    view = await client.get(
        f"/api/v1/admin/characters/{cid}/progression",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert view.status_code == 200
    assert view.json()["level"] == 10


@pytest.mark.asyncio
async def test_no_public_xp_post_endpoint(client: AsyncClient):
    tok = await _register_login(client, "pub_xp", "pub_xp@example.com")
    cid = await _create_character(client, tok["accessToken"], "PubXp")
    for path in (
        f"/api/v1/characters/{cid}/xp",
        "/api/v1/xp",
        f"/api/v1/progression/{cid}/xp",
    ):
        r = await client.post(path, headers={"Authorization": f"Bearer {tok['accessToken']}"}, json={"amount": 1})
        assert r.status_code in {404, 405, 422}


@pytest.mark.asyncio
async def test_cache_hit_miss_invalidate(db_session: AsyncSession, redis_client):
    from app.models import AccountStatus, CharacterStatus
    from app.security.password import PasswordService

    account = Account(
        id=new_uuid7(),
        username="cache_u",
        email="cache_u@example.com",
        password_hash=PasswordService().hash_password("senha-segura-10"),
        status=AccountStatus.active,
    )
    db_session.add(account)
    await db_session.flush()
    character = Character(
        id=new_uuid7(),
        account_id=account.id,
        slot_number=1,
        name="CacheHero",
        status=CharacterStatus.active,
    )
    db_session.add(character)
    await db_session.commit()

    cache = ProgressionCache(redis_client)
    assert await cache.get(character.id) is None
    svc = ExperienceService(db_session, redis_client, cache=cache)
    await svc.add_xp(character.id, 100, XpSource.SYSTEM, idempotency_key="cache-1")
    hit = await cache.get(character.id)
    assert hit is not None and hit["xp"] == 100
    await cache.invalidate(character.id)
    assert await redis_client.get(cache_key(character.id)) is None
    # fallback: leitura direto do PG
    snap = await svc.get_snapshot(character.id, use_cache=True)
    assert snap.xp == 100
    await db_session.commit()


@pytest.mark.asyncio
async def test_character_ready_returns_progression(
    client: AsyncClient, db_session: AsyncSession, redis_client
):
    tok = await _register_login(client, "ready_p", "ready_p@example.com")
    cid = await _create_character(client, tok["accessToken"], "ReadyProg")
    from app.models import EngineProfile

    db_session.add(EngineProfile(character_id=cid, server_id="skyrp-local-1", profile_id=77001))
    await db_session.commit()

    r = await client.post(
        "/internal/v1/game/inventory/character-ready",
        headers={"X-Service-Key": "test-service-key"},
        json={"profileId": 77001, "actorId": 1, "characterId": str(cid)},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert "progression" in body
    assert body["progression"]["level"] == 1
    assert body["progression"]["xp"] == 0


@pytest.mark.asyncio
async def test_parallel_add_xp_final_sum(db_session: AsyncSession, redis_client, engine_and_sessionmaker):
    """Duas sessions concorrentes com locks distintos — XP final correto."""
    from app.models import AccountStatus, CharacterStatus
    from app.security.password import PasswordService

    _engine, Session = engine_and_sessionmaker
    async with Session() as s:
        account = Account(
            id=new_uuid7(),
            username="par_xp",
            email="par_xp@example.com",
            password_hash=PasswordService().hash_password("senha-segura-10"),
            status=AccountStatus.active,
        )
        s.add(account)
        await s.flush()
        character = Character(
            id=new_uuid7(),
            account_id=account.id,
            slot_number=1,
            name="ParXpHero",
            status=CharacterStatus.active,
        )
        s.add(character)
        await s.commit()
        cid = character.id

    async def grant(key: str, amount: int) -> int:
        async with Session() as session:
            svc = ExperienceService(session, redis_client)
            result = await svc.add_xp(cid, amount, XpSource.SYSTEM, idempotency_key=key)
            await session.commit()
            return result.new_xp

    await asyncio.gather(grant("p1", 150), grant("p2", 250))
    async with Session() as session:
        row = await session.get(CharacterProgressionRow, cid)
        assert row is not None
        assert int(row.xp) == 400
