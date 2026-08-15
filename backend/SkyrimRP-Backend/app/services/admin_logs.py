from __future__ import annotations

from datetime import timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.security_utils import utcnow
from app.models import Account, AdminAction, AuditLog, Character, EconomyTransaction, InventoryTransactionRow
from app.schemas.admin_protocol import InternalAdminLogsRequest, InternalAdminLogsResponse
from app.services.admin_authorization import AdminAuthorizationService


class AdminLogsService:
    """Read model normalizado. As fontes originais continuam sendo a verdade."""

    def __init__(self, db: AsyncSession, authorization: AdminAuthorizationService) -> None:
        self._db = db
        self._authorization = authorization

    async def snapshot(self, request: InternalAdminLogsRequest) -> InternalAdminLogsResponse:
        await self._authorization.authorize(request)
        since = utcnow() - timedelta(minutes=request.periodMinutes)
        fetch_limit = min(max(request.page * request.pageSize * 4, 200), 2000)
        admin = (await self._db.scalars(select(AdminAction).where(AdminAction.created_at >= since)
            .order_by(AdminAction.created_at.desc()).limit(fetch_limit))).all()
        economy = (await self._db.scalars(select(EconomyTransaction).where(EconomyTransaction.created_at >= since)
            .order_by(EconomyTransaction.created_at.desc()).limit(fetch_limit))).all()
        inventory = (await self._db.scalars(select(InventoryTransactionRow).options(selectinload(InventoryTransactionRow.items))
            .where(InventoryTransactionRow.created_at >= since).order_by(InventoryTransactionRow.created_at.desc())
            .limit(fetch_limit))).all()
        auth = (await self._db.scalars(select(AuditLog).where(
            AuditLog.created_at >= since,
            AuditLog.event_type.in_(["login_success", "logout", "ticket_consumed", "login_failed"]),
        ).order_by(AuditLog.created_at.desc()).limit(fetch_limit))).all()

        char_ids: set[UUID] = set()
        account_ids: set[UUID] = set()
        for row in admin:
            char_ids.update(x for x in [row.actor_character_id, row.target_character_id] if x)
            account_ids.update(x for x in [row.actor_account_id, row.target_account_id] if x)
        for row in economy:
            char_ids.update(x for x in [row.character_id, row.actor_character_id] if x)
            if row.actor_account_id: account_ids.add(row.actor_account_id)
        for row in inventory:
            char_ids.update(x for x in [row.source_character_id, row.target_character_id] if x)
        for row in auth:
            char_ids.update(x for x in [row.character_id] if x)
            account_ids.update(x for x in [row.account_id] if x)
        characters = {row.id: row for row in (await self._db.scalars(select(Character).where(Character.id.in_(char_ids)))).all()} if char_ids else {}
        accounts = {row.id: row for row in (await self._db.scalars(select(Account).where(Account.id.in_(account_ids)))).all()} if account_ids else {}

        events: list[dict[str, Any]] = []
        for row in admin:
            actor = self._name(row.actor_character_id, row.actor_account_id, characters, accounts)
            target = self._name(row.target_character_id, row.target_account_id, characters, accounts)
            moderation_action = row.action_type.removeprefix("ADMIN_")
            category = "PUNISHMENTS" if "PUNISH" in row.action_type or moderation_action in {"WARN", "KICK", "TEMP_BAN", "PERMANENT_BAN", "UNBAN"} else "ADMIN"
            events.append(self._event(row.id, row.created_at, category, row.action_type, actor, target,
                "NOTICE" if row.success else "WARNING", row.result, row.reason,
                {"permission": row.required_permission, "errorCode": row.error_code}, row.correlation_id))
        for row in economy:
            events.append(self._event(row.id, row.created_at, "ECONOMY", row.transaction_type.value,
                self._name(row.actor_character_id, row.actor_account_id, characters, accounts),
                self._name(row.character_id, None, characters, accounts), "NOTICE", row.source_type, row.reason,
                {"amount": int(row.amount), "currency": row.currency, "balanceAfter": int(row.balance_after), "sourceType": row.source_type}, None))
        for row in inventory:
            if row.status.value not in {"APPLIED", "FAILED", "REQUIRES_RECONCILIATION", "ROLLED_BACK"}: continue
            events.append(self._event(row.id, row.applied_at or row.updated_at or row.created_at, "INVENTORY", row.transaction_type.value,
                self._name(row.source_character_id, None, characters, accounts), self._name(row.target_character_id, None, characters, accounts),
                "INFO" if row.status.value == "APPLIED" else "WARNING", row.status.value, row.reason,
                {"items": [{"baseId": int(item.base_id), "quantity": item.quantity, "operation": item.operation,
                            "editorId": item.editor_id} for item in row.items], "errorCode": row.error_code}, row.correlation_id))
        for row in auth:
            event_type = "PLAYER_AUTHENTICATED" if row.event_type in {"login_success", "ticket_consumed"} else "PLAYER_DISCONNECTED" if row.event_type == "logout" else "LOGIN_FAILED"
            events.append(self._event(row.id, row.created_at, "LOGIN" if event_type != "PLAYER_DISCONNECTED" else "LOGOUT", event_type,
                self._name(row.character_id, row.account_id, characters, accounts), None,
                "INFO" if row.result == "success" else "WARNING", row.result, None, {}, None))

        categories = sorted({event["category"] for event in events})
        requested = {value.upper() for value in request.categories}
        player = (request.player or "").casefold().strip()
        location = (request.location or "").casefold().strip()
        filtered = [event for event in events
            if (not requested or event["category"] in requested)
            and (not request.severity or event["severity"] == request.severity)
            and (not player or player in f'{event.get("actorName", "")} {event.get("targetName", "")}'.casefold())
            and (not location or location in str(event.get("location") or "").casefold())]
        filtered.sort(key=lambda event: event["timestamp"], reverse=True)
        start = (request.page - 1) * request.pageSize
        last_minute = utcnow() - timedelta(minutes=1)
        rate = sum(1 for event in events if event["timestamp"] >= last_minute.isoformat())
        return InternalAdminLogsResponse(requestId=request.requestId, events=filtered[start:start + request.pageSize],
            total=len(filtered), page=request.page, pageSize=request.pageSize, eventsPerMinute=rate,
            generatedAt=utcnow().isoformat(), availableCategories=categories)

    @staticmethod
    def _name(character_id, account_id, characters, accounts):
        if character_id and character_id in characters: return characters[character_id].name
        if account_id and account_id in accounts: return accounts[account_id].username
        return None

    @staticmethod
    def _event(event_id, timestamp, category, event_type, actor, target, severity, result, summary, payload, correlation):
        return {"eventId": str(event_id), "category": category, "eventType": event_type,
            "actorCharacterId": None, "actorName": actor, "targetCharacterId": None, "targetName": target,
            "timestamp": timestamp.isoformat(), "worldspace": None, "location": None, "severity": severity,
            "result": result, "summary": summary, "payload": {k: v for k, v in payload.items() if v is not None},
            "correlationId": correlation}
