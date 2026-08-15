from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.core.ids import new_uuid7
from app.core.security_utils import utcnow
from app.models import Account, AdminAction, AuditLog, Character, EconomyTransaction, EconomyTransactionType
from app.schemas.admin_protocol import AdminActionCode, InternalAdminLogsRequest
from app.services.admin_logs import AdminLogsService


class Allow:
    def __init__(self): self.calls = 0
    async def authorize(self, request):
        self.calls += 1
        assert request.action == AdminActionCode.LOGS_READ
        return SimpleNamespace(authorized=True)


async def seed(db):
    account_id, actor_id, target_id = uuid4(), uuid4(), uuid4()
    db.add(Account(id=account_id, username="staff_logs", email="logs@test.local", password_hash="x", status="active"))
    db.add_all([
        Character(id=actor_id, account_id=account_id, slot_number=1, name="Staff Logs", status="active"),
        Character(id=target_id, account_id=account_id, slot_number=2, name="Target Logs", status="active"),
    ])
    db.add(AdminAction(id=new_uuid7(), actor_account_id=account_id, actor_character_id=actor_id,
        target_character_id=target_id, action_type="ADMIN_WARN", required_permission="punishments.warn",
        reason="Regra violada", result="success", success=True, created_at=utcnow()))
    db.add(EconomyTransaction(id=new_uuid7(), character_id=target_id, currency="GOLD",
        transaction_type=EconomyTransactionType.CREDIT, amount=500, balance_before=0, balance_after=500,
        source_type="ADMIN_CREDIT", actor_account_id=account_id, actor_character_id=actor_id,
        reason="Evento econômico", idempotency_key=f"logs-{uuid4()}", created_at=utcnow()))
    db.add(AuditLog(id=new_uuid7(), account_id=account_id, character_id=target_id,
        event_type="login_success", result="success", ip_hash="never-expose-this", created_at=utcnow()))
    await db.commit()
    return actor_id


def query(actor_id, **kwargs):
    return InternalAdminLogsRequest(version=1, requestId="logs-request-001", action=AdminActionCode.LOGS_READ,
        serverId="skyrp-local-1", gameSessionId="session-1", actorProfileId=1,
        actorCharacterId=actor_id, periodMinutes=60, page=1, pageSize=50, **kwargs)


@pytest.mark.asyncio
async def test_logs_normalize_real_sources_without_sensitive_ip(db_session):
    actor_id = await seed(db_session)
    auth = Allow()
    result = await AdminLogsService(db_session, auth).snapshot(query(actor_id))
    assert auth.calls == 1
    assert {event["category"] for event in result.events} == {"PUNISHMENTS", "ECONOMY", "LOGIN"}
    assert any(event["eventType"] == "CREDIT" and event["payload"]["amount"] == 500 for event in result.events)
    assert "never-expose-this" not in result.model_dump_json()
    assert result.eventsPerMinute == 3


@pytest.mark.asyncio
async def test_logs_filter_category_player_and_severity(db_session):
    actor_id = await seed(db_session)
    service = AdminLogsService(db_session, Allow())
    result = await service.snapshot(query(actor_id, categories=["ECONOMY"], player="Target", severity="NOTICE"))
    assert result.total == 1
    assert result.events[0]["eventType"] == "CREDIT"
    empty = await service.snapshot(query(actor_id, categories=["KILLS"]))
    assert empty.total == 0
    assert "KILLS" not in empty.availableCategories


@pytest.mark.asyncio
async def test_logs_pagination_is_deterministic(db_session):
    actor_id = await seed(db_session)
    service = AdminLogsService(db_session, Allow())
    first = await service.snapshot(InternalAdminLogsRequest(**{**query(actor_id).model_dump(), "pageSize": 2}))
    second = await service.snapshot(InternalAdminLogsRequest(**{**query(actor_id).model_dump(), "page": 2, "pageSize": 2}))
    assert first.total == 3
    assert len(first.events) == 2 and len(second.events) == 1
    assert {event["eventId"] for event in first.events}.isdisjoint({event["eventId"] for event in second.events})
