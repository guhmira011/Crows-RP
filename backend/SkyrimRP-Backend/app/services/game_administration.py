from __future__ import annotations

from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security_utils import utcnow
from app.models import Character, GameTicket, GameTicketStatus, RefreshSession, RefreshSessionStatus


class GameAdministrationService:
    def __init__(self, db: AsyncSession, redis) -> None:
        self._db = db
        self._redis = redis

    async def invalidate_pending_tickets(self, account_id: UUID) -> int:
        now = utcnow()
        result = await self._db.execute(
            update(GameTicket)
            .where(
                GameTicket.account_id == account_id,
                GameTicket.status == GameTicketStatus.pending,
            )
            .values(status=GameTicketStatus.invalidated)
        )
        await self._db.flush()
        # Best-effort: clear redis ticket keys unknown without hash; presence cleanup below.
        return int(result.rowcount or 0)

    async def revoke_refresh_sessions(self, account_id: UUID) -> int:
        now = utcnow()
        result = await self._db.execute(
            update(RefreshSession)
            .where(
                RefreshSession.account_id == account_id,
                RefreshSession.status == RefreshSessionStatus.active,
            )
            .values(status=RefreshSessionStatus.revoked, revoked_at=now)
        )
        await self._db.flush()
        return int(result.rowcount or 0)

    async def request_kick_account(self, account_id: UUID) -> None:
        await self._redis.setex(f"kick_request:account:{account_id}", 60, "1")
        chars = (
            await self._db.scalars(select(Character.id).where(Character.account_id == account_id))
        ).all()
        for cid in chars:
            await self._redis.setex(f"kick_request:{cid}", 60, "1")
            await self._redis.delete(f"presence:character:{cid}")

    async def disconnect_account(self, account_id: UUID) -> dict[str, int]:
        tickets = await self.invalidate_pending_tickets(account_id)
        await self.request_kick_account(account_id)
        return {"ticketsInvalidated": tickets}

    async def revoke_session(self, session_id: UUID) -> bool:
        session = await self._db.get(RefreshSession, session_id)
        if not session or session.status != RefreshSessionStatus.active:
            return False
        session.status = RefreshSessionStatus.revoked
        session.revoked_at = utcnow()
        await self._db.flush()
        return True
