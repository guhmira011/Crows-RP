"""Party System — convites, membership, XP compartilhada, friendly-fire lookup."""

from __future__ import annotations

import json
from datetime import timedelta
from uuid import UUID

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ids import new_uuid7
from app.core.security_utils import utcnow
from app.domain.party.errors import (
    PARTY_FULL,
    PARTY_INVITE_EXPIRED,
    PARTY_INVITE_INVALID,
    PARTY_INVITE_PENDING,
    PARTY_NOT_LEADER,
    PARTY_SELF_DENIED,
    PARTY_TARGET_IN_OTHER,
    PARTY_TARGET_OFFLINE,
    PartyError,
)
from app.domain.party.xp import split_combat_xp
from app.models import Account, AccountStatus, Character, CharacterStatus, EngineProfile
from app.models.combat import CombatXpRewardRow
from app.models.progression import CharacterProgressionRow, XpTransactionRow
from app.security.password import PasswordService
from app.services.party import PartyService
from sqlalchemy import select


def test_split_combat_xp_preserves_total():
    a, b, c = new_uuid7(), new_uuid7(), new_uuid7()
    shares = split_combat_xp(100, [b, c, a], a)
    assert sum(n for _, n in shares) == 100
    assert shares[0] == (a, 34)
    assert {cid for cid, _ in shares[1:]} == {b, c}
    assert [n for _, n in shares[1:]] == [33, 33]


def test_split_combat_xp_solo_and_even():
    killer = new_uuid7()
    other = new_uuid7()
    assert split_combat_xp(100, [killer], killer) == [(killer, 100)]
    assert split_combat_xp(100, [killer, other], killer) == [(killer, 50), (other, 50)]
    assert split_combat_xp(0, [killer], killer) == []


async def _character(db: AsyncSession, name: str, profile_id: int) -> Character:
    account = Account(
        id=new_uuid7(),
        username=f"u_{name.lower()}_{profile_id}",
        email=f"{name.lower()}{profile_id}@example.com",
        password_hash=PasswordService().hash_password("senha-segura-10"),
        status=AccountStatus.active,
    )
    db.add(account)
    await db.flush()
    character = Character(
        id=new_uuid7(),
        account_id=account.id,
        slot_number=1,
        name=name,
        status=CharacterStatus.active,
    )
    db.add(character)
    await db.flush()
    db.add(EngineProfile(character_id=character.id, server_id="skyrp-local-1", profile_id=profile_id))
    await db.commit()
    return character


async def _online(redis, character: Character, cell: str | None = "3bcad:skyrim.esm") -> None:
    payload = {"profileId": 1, "actorId": 1}
    if cell:
        payload["cellDesc"] = cell.strip().lower()
        await redis.set(f"party:cell:{character.id}", payload["cellDesc"], ex=180)
    await redis.set(f"presence:character:{character.id}", json.dumps(payload), ex=600)


def _party(db: AsyncSession, redis) -> PartyService:
    from app.core.config import Settings

    return PartyService(
        db,
        redis,
        settings=Settings(
            database_url="sqlite+aiosqlite:///:memory:",
            jwt_secret="test-secret-key-at-least-32-characters-long",
            party_max_members=5,
            party_invite_timeout_seconds=30,
            party_xp_require_same_cell=True,
        ),
    )


async def _form_party(svc: PartyService, a: Character, b: Character) -> None:
    snap = await svc.invite(a.id, b.id, require_online=True)
    invite_id = snap.pendingInvite.inviteId  # type: ignore[union-attr]
    await svc.accept(invite_id, b.id)


@pytest.mark.asyncio
async def test_invite_accept_creates_party(db_session: AsyncSession, redis_client):
    a = await _character(db_session, "Lucas", 101)
    b = await _character(db_session, "Bjorn", 102)
    await _online(redis_client, a)
    await _online(redis_client, b)
    svc = _party(db_session, redis_client)

    invited = await svc.invite(a.id, b.id)
    assert invited.pendingInvite is not None
    assert invited.pendingInvite.inviterName == "Lucas"
    assert invited.partyId is None

    after = await svc.accept(invited.pendingInvite.inviteId, b.id)
    assert after.partyId is not None
    assert after.leaderCharacterId == a.id
    names = {m.displayName: m.role for m in after.members}
    assert names == {"Lucas": "LEADER", "Bjorn": "MEMBER"}
    assert await svc.are_party_members(a.id, b.id)
    assert not await svc.are_party_members(a.id, a.id)


@pytest.mark.asyncio
async def test_invite_validations(db_session: AsyncSession, redis_client):
    a = await _character(db_session, "Ava", 111)
    b = await _character(db_session, "Bram", 112)
    await _online(redis_client, a)
    svc = _party(db_session, redis_client)

    with pytest.raises(PartyError) as self_err:
        await svc.invite(a.id, a.id)
    assert self_err.value.code == PARTY_SELF_DENIED

    with pytest.raises(PartyError) as off:
        await svc.invite(a.id, b.id)
    assert off.value.code == PARTY_TARGET_OFFLINE

    await _online(redis_client, b)
    first = await svc.invite(a.id, b.id)
    with pytest.raises(PartyError) as dup:
        await svc.invite(a.id, b.id)
    assert dup.value.code == PARTY_INVITE_PENDING

    await svc.decline(first.pendingInvite.inviteId, b.id)  # type: ignore[union-attr]
    empty = await svc.snapshot(b.id)
    assert empty.pendingInvite is None
    assert empty.partyId is None


@pytest.mark.asyncio
async def test_invite_expires(db_session: AsyncSession, redis_client):
    a = await _character(db_session, "ExpA", 121)
    b = await _character(db_session, "ExpB", 122)
    await _online(redis_client, a)
    await _online(redis_client, b)
    svc = _party(db_session, redis_client)
    snap = await svc.invite(a.id, b.id)
    invite_id = snap.pendingInvite.inviteId  # type: ignore[union-attr]
    from app.models.party import PartyInviteRow

    row = await db_session.get(PartyInviteRow, invite_id)
    assert row is not None
    row.expires_at = utcnow() - timedelta(seconds=1)
    await db_session.flush()
    with pytest.raises(PartyError) as exp:
        await svc.accept(invite_id, b.id)
    assert exp.value.code == PARTY_INVITE_EXPIRED


@pytest.mark.asyncio
async def test_cannot_accept_others_invite(db_session: AsyncSession, redis_client):
    a = await _character(db_session, "OwnA", 131)
    b = await _character(db_session, "OwnB", 132)
    c = await _character(db_session, "OwnC", 133)
    for ch in (a, b, c):
        await _online(redis_client, ch)
    svc = _party(db_session, redis_client)
    snap = await svc.invite(a.id, b.id)
    with pytest.raises(PartyError) as inv:
        await svc.accept(snap.pendingInvite.inviteId, c.id)  # type: ignore[union-attr]
    assert inv.value.code == PARTY_INVITE_INVALID


@pytest.mark.asyncio
async def test_already_in_party_and_full(db_session: AsyncSession, redis_client):
    leader = await _character(db_session, "Lead", 141)
    members = [await _character(db_session, f"M{i}", 142 + i) for i in range(5)]
    extra = await _character(db_session, "Extra", 150)
    await _online(redis_client, leader)
    for m in members + [extra]:
        await _online(redis_client, m)
    svc = _party(db_session, redis_client)
    await _form_party(svc, leader, members[0])
    for m in members[1:4]:
        snap = await svc.invite(leader.id, m.id)
        await svc.accept(snap.pendingInvite.inviteId, m.id)  # type: ignore[union-attr]
    # 5 members: leader + 4
    with pytest.raises(PartyError) as full:
        await svc.invite(leader.id, members[4].id)
    assert full.value.code == PARTY_FULL

    with pytest.raises(PartyError) as other:
        await svc.invite(extra.id, members[0].id)
    assert other.value.code == PARTY_TARGET_IN_OTHER


@pytest.mark.asyncio
async def test_leave_kick_promote_disband(db_session: AsyncSession, redis_client):
    a = await _character(db_session, "LeadP", 161)
    b = await _character(db_session, "MemB", 162)
    c = await _character(db_session, "MemC", 163)
    for ch in (a, b, c):
        await _online(redis_client, ch)
    svc = _party(db_session, redis_client)
    await _form_party(svc, a, b)
    snap = await svc.invite(a.id, c.id)
    await svc.accept(snap.pendingInvite.inviteId, c.id)  # type: ignore[union-attr]

    kicked = await svc.kick(a.id, c.id)
    assert all(m.characterId != c.id for m in kicked.members)
    assert not await svc.are_party_members(a.id, c.id)

    promoted = await svc.promote(a.id, b.id)
    assert promoted.leaderCharacterId == b.id
    roles = {m.characterId: m.role for m in promoted.members}
    assert roles[b.id] == "LEADER"
    assert roles[a.id] == "MEMBER"

    with pytest.raises(PartyError) as not_leader:
        await svc.kick(a.id, b.id)
    assert not_leader.value.code == PARTY_NOT_LEADER

    left = await svc.leave(a.id)
    assert left.partyId is None
    remain = await svc.snapshot(b.id)
    assert remain.partyId is not None
    assert len(remain.members) == 1

    gone = await svc.disband(b.id)
    assert gone.partyId is None
    assert await svc.get_party_id(b.id) is None


@pytest.mark.asyncio
async def test_leader_leave_transfers_to_oldest_online(db_session: AsyncSession, redis_client):
    a = await _character(db_session, "OldLead", 171)
    b = await _character(db_session, "First", 172)
    c = await _character(db_session, "Second", 173)
    for ch in (a, b, c):
        await _online(redis_client, ch)
    svc = _party(db_session, redis_client)
    await _form_party(svc, a, b)
    snap = await svc.invite(a.id, c.id)
    await svc.accept(snap.pendingInvite.inviteId, c.id)  # type: ignore[union-attr]
    await svc.leave(a.id)
    remain = await svc.snapshot(b.id)
    assert remain.leaderCharacterId == b.id


@pytest.mark.asyncio
async def test_leader_leave_last_member_disbands(db_session: AsyncSession, redis_client):
    a = await _character(db_session, "SoloL", 181)
    b = await _character(db_session, "SoloM", 182)
    await _online(redis_client, a)
    await _online(redis_client, b)
    svc = _party(db_session, redis_client)
    await _form_party(svc, a, b)
    await svc.leave(b.id)
    await svc.leave(a.id)
    assert await svc.get_party_id(a.id) is None
    assert await svc.get_party_id(b.id) is None


@pytest.mark.asyncio
async def test_disconnect_keeps_membership(db_session: AsyncSession, redis_client):
    a = await _character(db_session, "OnA", 191)
    b = await _character(db_session, "OnB", 192)
    await _online(redis_client, a)
    await _online(redis_client, b)
    svc = _party(db_session, redis_client)
    await _form_party(svc, a, b)
    await redis_client.delete(f"presence:character:{b.id}")
    snap = await svc.snapshot(a.id)
    online = {m.characterId: m.online for m in snap.members}
    assert online[a.id] is True
    assert online[b.id] is False
    assert await svc.are_party_members(a.id, b.id)
    await _online(redis_client, b)
    snap2 = await svc.snapshot(b.id)
    assert snap2.partyId == snap.partyId
    assert all(m.online for m in snap2.members)


@pytest.mark.asyncio
async def test_accept_same_invite_twice(db_session: AsyncSession, redis_client):
    a = await _character(db_session, "DupA", 201)
    b = await _character(db_session, "DupB", 202)
    await _online(redis_client, a)
    await _online(redis_client, b)
    svc = _party(db_session, redis_client)
    snap = await svc.invite(a.id, b.id)
    invite_id = snap.pendingInvite.inviteId  # type: ignore[union-attr]
    await svc.accept(invite_id, b.id)
    with pytest.raises(PartyError) as again:
        await svc.accept(invite_id, b.id)
    assert again.value.code == PARTY_INVITE_INVALID


@pytest.mark.asyncio
async def test_last_slot_second_accept_fails(db_session: AsyncSession, redis_client):
    leader = await _character(db_session, "SlotL", 211)
    filled = [await _character(db_session, f"F{i}", 212 + i) for i in range(3)]
    e = await _character(db_session, "SlotE", 216)
    f = await _character(db_session, "SlotF", 217)
    for ch in [leader, *filled, e, f]:
        await _online(redis_client, ch)
    svc = _party(db_session, redis_client)
    await _form_party(svc, leader, filled[0])
    for m in filled[1:]:
        s = await svc.invite(leader.id, m.id)
        await svc.accept(s.pendingInvite.inviteId, m.id)  # type: ignore[union-attr]
    # 4 members, max 5 — two invites for last slot
    ie = await svc.invite(leader.id, e.id)
    iff = await svc.invite(leader.id, f.id)
    await svc.accept(ie.pendingInvite.inviteId, e.id)  # type: ignore[union-attr]
    with pytest.raises(PartyError) as full:
        await svc.accept(iff.pendingInvite.inviteId, f.id)  # type: ignore[union-attr]
    assert full.value.code == PARTY_FULL


@pytest.mark.asyncio
async def test_xp_eligibility_cell_and_offline(db_session: AsyncSession, redis_client):
    a = await _character(db_session, "XpA", 221)
    b = await _character(db_session, "XpB", 222)
    c = await _character(db_session, "XpC", 223)
    await _online(redis_client, a, "cell-a")
    await _online(redis_client, b, "cell-a")
    await _online(redis_client, c, "cell-b")
    svc = _party(db_session, redis_client)
    await _form_party(svc, a, b)
    s = await svc.invite(a.id, c.id)
    await svc.accept(s.pendingInvite.inviteId, c.id)  # type: ignore[union-attr]

    same = await svc.get_eligible_xp_members(a.id, "cell-a")
    assert set(same) == {a.id, b.id}

    await redis_client.delete(f"presence:character:{b.id}")
    only_killer = await svc.get_eligible_xp_members(a.id, "cell-a")
    assert only_killer == [a.id]

    d = await _character(db_session, "XpD", 224)
    await _online(redis_client, d, None)
    s2 = await svc.invite(a.id, d.id)
    await svc.accept(s2.pendingInvite.inviteId, d.id)  # type: ignore[union-attr]
    missing_cell = await svc.get_eligible_xp_members(a.id, "43fab:Skyrim.esm")
    assert a.id in missing_cell
    assert d.id in missing_cell


@pytest.mark.asyncio
async def test_combat_xp_shared_and_solo(
    client: AsyncClient, db_session: AsyncSession, redis_client
):
    now = utcnow()
    db_session.add(
        CombatXpRewardRow(
            template_id="party-share-mob",
            display_name="Party Share Mob",
            base_form_desc="c0ffee:skyrim.esm",
            base_xp=100,
            xp_per_level=0,
            enabled=True,
            created_at=now,
            updated_at=now,
        )
    )
    await db_session.commit()

    async def register(name: str, email: str) -> tuple[str, UUID]:
        r = await client.post(
            "/api/v1/auth/register",
            json={"username": name, "email": email, "password": "senha-segura-10"},
        )
        assert r.status_code == 201, r.text
        login = await client.post("/api/v1/auth/login", json={"login": name, "password": "senha-segura-10"})
        token = login.json()["accessToken"]
        ch = await client.post(
            "/api/v1/characters",
            headers={"Authorization": f"Bearer {token}"},
            json={"name": name.title(), "slotNumber": 1},
        )
        return token, UUID(ch.json()["id"])

    _ta, a_id = await register("pxa", "pxa@example.com")
    _tb, b_id = await register("pxb", "pxb@example.com")
    svc = _party(db_session, redis_client)
    a = await db_session.get(Character, a_id)
    b = await db_session.get(Character, b_id)
    assert a and b
    await _online(redis_client, a, "3bcad:skyrim.esm")
    await _online(redis_client, b, "3bcad:skyrim.esm")
    await _form_party(svc, a, b)
    await db_session.commit()

    kill = await client.post(
        "/internal/v1/game/combat/kill",
        headers={"X-Service-Key": "test-service-key"},
        json={
            "spawnId": "dungeon:party:share:1",
            "killerCharacterId": str(a_id),
            "baseFormDesc": "c0ffee:Skyrim.esm",
            "referenceFormDesc": "c0ffee:Skyrim.esm",
            "cellDesc": "3bcad:Skyrim.esm",
        },
    )
    assert kill.status_code == 200, kill.text
    body = kill.json()
    assert body["awarded"] is True
    assert body["amount"] == 50

    pa = await db_session.get(CharacterProgressionRow, a_id)
    pb = await db_session.get(CharacterProgressionRow, b_id)
    assert pa is not None and pb is not None
    assert pa.xp == 50
    assert pb.xp == 50

    txs = list(
        await db_session.scalars(select(XpTransactionRow).where(XpTransactionRow.source_id == "dungeon:party:share:1"))
    )
    assert len(txs) == 2
    assert sum(int(t.amount) for t in txs) == 100

    await redis_client.delete(f"presence:character:{b_id}")
    kill2 = await client.post(
        "/internal/v1/game/combat/kill",
        headers={"X-Service-Key": "test-service-key"},
        json={
            "spawnId": "dungeon:party:share:2",
            "killerCharacterId": str(a_id),
            "baseFormDesc": "c0ffee:Skyrim.esm",
            "referenceFormDesc": "c0ffee:Skyrim.esm",
            "cellDesc": "3bcad:Skyrim.esm",
        },
    )
    assert kill2.status_code == 200, kill2.text
    await db_session.refresh(pa)
    await db_session.refresh(pb)
    assert pa.xp == 150
    assert pb.xp == 50


@pytest.mark.asyncio
async def test_friendly_fire_lookup_and_self(db_session: AsyncSession, redis_client):
    a = await _character(db_session, "FfA", 231)
    b = await _character(db_session, "FfB", 232)
    c = await _character(db_session, "FfC", 233)
    for ch in (a, b, c):
        await _online(redis_client, ch)
    svc = _party(db_session, redis_client)
    await _form_party(svc, a, b)
    assert await svc.are_party_members(a.id, b.id)
    assert await svc.are_party_members(b.id, a.id)
    assert not await svc.are_party_members(a.id, c.id)
    assert not await svc.are_party_members(a.id, a.id)
    await svc.leave(b.id)
    assert not await svc.are_party_members(a.id, b.id)


@pytest.mark.asyncio
async def test_http_invite_accept_and_get(client: AsyncClient, db_session: AsyncSession, redis_client):
    async def boot(username: str) -> tuple[str, UUID]:
        r = await client.post(
            "/api/v1/auth/register",
            json={"username": username, "email": f"{username}@example.com", "password": "senha-segura-10"},
        )
        assert r.status_code == 201, r.text
        login = await client.post(
            "/api/v1/auth/login", json={"login": username, "password": "senha-segura-10"}
        )
        token = login.json()["accessToken"]
        ch = await client.post(
            "/api/v1/characters",
            headers={"Authorization": f"Bearer {token}"},
            json={"name": username.title(), "slotNumber": 1},
        )
        return token, UUID(ch.json()["id"])

    ta, a_id = await boot("htpa")
    tb, b_id = await boot("htpb")
    a = await db_session.get(Character, a_id)
    b = await db_session.get(Character, b_id)
    assert a and b
    await _online(redis_client, a)
    await _online(redis_client, b)

    invited = await client.post(
        "/internal/v1/game/party/invite",
        headers={"X-Service-Key": "test-service-key"},
        json={"characterId": str(a_id), "targetCharacterId": str(b_id)},
    )
    assert invited.status_code == 200, invited.text
    invite_id = invited.json()["pendingInvite"]["inviteId"]

    acc = await client.post(
        f"/internal/v1/game/party/invites/{invite_id}/accept",
        headers={"X-Service-Key": "test-service-key"},
        json={"characterId": str(b_id)},
    )
    assert acc.status_code == 200, acc.text
    body = acc.json()
    assert body["leaderCharacterId"] == str(a_id)
    assert len(body["members"]) == 2

    mine = await client.get(
        f"/api/v1/characters/{a_id}/party",
        headers={"Authorization": f"Bearer {ta}"},
    )
    assert mine.status_code == 200, mine.text
    assert mine.json()["partyId"] == body["partyId"]

    same = await client.get(
        "/internal/v1/game/party/are-members",
        headers={"X-Service-Key": "test-service-key"},
        params={"a": str(a_id), "b": str(b_id)},
    )
    assert same.json()["sameParty"] is True
    _ = tb
