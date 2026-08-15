from __future__ import annotations

from types import SimpleNamespace
from uuid import uuid4

import pytest
from sqlalchemy import func, select

from app.core.config import Settings
from app.core.errors import AppError, INSUFFICIENT_FUNDS
from app.models import Account, Character, CharacterWallet, EconomyTransaction
from app.schemas.admin_protocol import AdminActionCode, InternalAdminEconomyActionRequest, InternalAdminEconomyReadRequest
from app.services.admin_audit import AdminAuditService
from app.services.economy import EconomyService


class AllowAuthorization:
    def __init__(self, account_id, character_id):
        self.result = SimpleNamespace(actorAccountId=account_id, actorCharacterId=character_id,
                                      roles=["SUPERADMIN"], priority=100)
    async def authorize(self, _request):
        return self.result


class FakeElevation:
    calls = 0
    async def create(self, _account, _password, scopes=None):
        self.calls += 1
        return {"elevationToken": "token", "expiresIn": 300}
    async def require(self, *_args, **_kwargs):
        return None


class FakeRealtime:
    def __init__(self): self.events = []
    async def publish(self, **kwargs):
        self.events.append(kwargs)
        return SimpleNamespace(sequence=len(self.events))


async def seeded(db_session):
    account_id, actor_id, target_id = uuid4(), uuid4(), uuid4()
    db_session.add(Account(id=account_id, username=f"u-{account_id}", email=f"{account_id}@test.local",
                           password_hash="hash", status="active"))
    db_session.add_all([
        Character(id=actor_id, account_id=account_id, slot_number=1, name=f"Actor-{actor_id}", status="active"),
        Character(id=target_id, account_id=account_id, slot_number=2, name=f"Target-{target_id}", status="active"),
    ])
    await db_session.commit()
    return account_id, actor_id, target_id


def request(action, actor_id, target_id, amount, key):
    return InternalAdminEconomyActionRequest(
        version=1, requestId=f"request-{key}", idempotencyKey=f"idem-{key}", action=action,
        serverId="skyrp-local-1", gameSessionId="session-1", actorProfileId=1,
        actorCharacterId=actor_id, targetCharacterId=target_id, amount=amount, reason="Teste automatizado")


@pytest.mark.asyncio
async def test_credit_debit_ledger_balance_and_realtime(db_session):
    account_id, actor_id, target_id = await seeded(db_session)
    realtime = FakeRealtime()
    service = EconomyService(db_session, Settings(economy_admin_elevation_threshold=999_999),
        AllowAuthorization(account_id, actor_id), FakeElevation(), AdminAuditService(db_session), realtime)
    credited = await service.mutate(request(AdminActionCode.ECONOMY_CREDIT, actor_id, target_id, 500, "credit01"))
    debited = await service.mutate(request(AdminActionCode.ECONOMY_DEBIT, actor_id, target_id, 125, "debit001"))
    assert (credited.balanceBefore, credited.balanceAfter) == (0, 500)
    assert (debited.balanceBefore, debited.balanceAfter) == (500, 375)
    assert await service.get_balance(target_id) == (375, 2)
    assert await db_session.scalar(select(func.count(EconomyTransaction.id))) == 2
    assert {event["event_type"] for event in realtime.events} == {
        "economy:transaction:created", "economy:balance:updated", "admin:economy:indicator:updated"}


@pytest.mark.asyncio
async def test_idempotency_does_not_double_credit(db_session):
    account_id, actor_id, target_id = await seeded(db_session)
    service = EconomyService(db_session, Settings(economy_admin_elevation_threshold=999_999),
        AllowAuthorization(account_id, actor_id), FakeElevation(), AdminAuditService(db_session), FakeRealtime())
    body = request(AdminActionCode.ECONOMY_CREDIT, actor_id, target_id, 100, "same-key")
    first = await service.mutate(body)
    replay = await service.mutate(body)
    assert replay.idempotentReplay is True
    assert replay.transactionId == first.transactionId
    assert await service.get_balance(target_id) == (100, 1)
    assert await db_session.scalar(select(func.count(EconomyTransaction.id))) == 1


@pytest.mark.asyncio
async def test_debit_insufficient_rolls_back_wallet_and_ledger(db_session):
    account_id, actor_id, target_id = await seeded(db_session)
    service = EconomyService(db_session, Settings(economy_admin_elevation_threshold=999_999),
        AllowAuthorization(account_id, actor_id), FakeElevation(), AdminAuditService(db_session), FakeRealtime())
    with pytest.raises(AppError) as exc:
        await service.mutate(request(AdminActionCode.ECONOMY_DEBIT, actor_id, target_id, 1, "no-funds"))
    assert exc.value.code == INSUFFICIENT_FUNDS
    await db_session.rollback()
    assert await service.get_balance(target_id) == (0, 0)
    assert await db_session.scalar(select(func.count(EconomyTransaction.id))) == 0


@pytest.mark.asyncio
async def test_snapshot_ranking_indicators_and_elevation_threshold(db_session):
    account_id, actor_id, target_id = await seeded(db_session)
    elevation = FakeElevation()
    service = EconomyService(db_session, Settings(economy_admin_elevation_threshold=100),
        AllowAuthorization(account_id, actor_id), elevation, AdminAuditService(db_session), FakeRealtime())
    body = request(AdminActionCode.ECONOMY_CREDIT, actor_id, target_id, 150, "elevated")
    body.elevationPassword = "secret"
    await service.mutate(body)
    snap = await service.snapshot(InternalAdminEconomyReadRequest(
        version=1, requestId="snapshot-001", action=AdminActionCode.ECONOMY_READ,
        serverId="skyrp-local-1", gameSessionId="session-1", actorProfileId=1,
        actorCharacterId=actor_id, periodDays=7, page=1, pageSize=20))
    assert elevation.calls == 1
    assert snap.indicators["circulation"] == 150
    assert snap.indicators["created"] == 150
    assert snap.ranking[0]["characterId"] == str(target_id)
    assert snap.charactersTotal == 2
    assert any(row["characterId"] == str(actor_id) and row["balance"] == 0 for row in snap.characters)


@pytest.mark.asyncio
async def test_snapshot_global_characters_search_status_and_zero_wallet(db_session):
    account_id, actor_id, target_id = await seeded(db_session)
    service = EconomyService(db_session, Settings(), AllowAuthorization(account_id, actor_id),
        FakeElevation(), AdminAuditService(db_session), FakeRealtime())
    request_body = dict(version=1, requestId="snapshot-filter", action=AdminActionCode.ECONOMY_READ,
        serverId="skyrp-local-1", gameSessionId="session-1", actorProfileId=1,
        actorCharacterId=actor_id, periodDays=1, page=1, pageSize=10)
    online = await service.snapshot(InternalAdminEconomyReadRequest(
        **request_body, query="Target", status="ONLINE", onlineCharacterIds=[target_id]))
    assert online.charactersTotal == 1
    assert online.characters[0]["online"] is True
    assert online.characters[0]["balance"] == 0
    offline = await service.snapshot(InternalAdminEconomyReadRequest(
        **request_body, status="OFFLINE", onlineCharacterIds=[target_id]))
    assert offline.charactersTotal == 1
    assert offline.characters[0]["characterId"] == str(actor_id)


@pytest.mark.asyncio
async def test_initial_skyrim_gold_is_imported_and_then_wallet_is_authoritative(db_session):
    account_id, actor_id, target_id = await seeded(db_session)
    service = EconomyService(db_session, Settings(), AllowAuthorization(account_id, actor_id),
        FakeElevation(), AdminAuditService(db_session), FakeRealtime())
    assert await service.synchronize_game_gold(target_id, 140, initial=True) == 140
    assert await service.get_balance(target_id) == (140, 1)
    # Depois da primeira importação, reconectar não pode apagar uma alteração administrativa.
    await service.mutate(request(AdminActionCode.ECONOMY_CREDIT, actor_id, target_id, 5000, "admin-real-gold"))
    assert await service.synchronize_game_gold(target_id, 140, initial=True) == 5140
    assert await service.get_balance(target_id) == (5140, 2)


@pytest.mark.asyncio
async def test_gameplay_gold_change_updates_wallet_and_ledger(db_session):
    account_id, actor_id, target_id = await seeded(db_session)
    service = EconomyService(db_session, Settings(), AllowAuthorization(account_id, actor_id),
        FakeElevation(), AdminAuditService(db_session), FakeRealtime())
    await service.synchronize_game_gold(target_id, 140, initial=True)
    assert await service.synchronize_game_gold(target_id, 115) == 115
    assert await service.get_balance(target_id) == (115, 2)
    rows = list((await db_session.scalars(select(EconomyTransaction).where(
        EconomyTransaction.character_id == target_id).order_by(EconomyTransaction.created_at))).all())
    assert [row.source_type for row in rows] == ["SKYRIM_INITIAL_IMPORT", "SKYRIM_GAMEPLAY_SYNC"]
