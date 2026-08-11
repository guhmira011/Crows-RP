from __future__ import annotations

import json
from datetime import timedelta
from uuid import UUID

from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.errors import (
    ACCOUNT_PUNISHED,
    CHARACTER_NOT_FOUND,
    SERVER_NOT_AUTHORIZED,
    TICKET_ALREADY_USED,
    TICKET_EXPIRED,
    TICKET_INVALID,
    VALIDATION_ERROR,
    AppError,
)
from app.core.ids import new_uuid7
from app.core.security_utils import generate_game_ticket, sha256_hex, ensure_utc, utcnow
from app.domain.permissions import GAME_BLOCKING_PUNISHMENT_TYPES
from app.models import (
    Account,
    Character,
    CharacterStatus,
    EngineProfile,
    GameTicket,
    GameTicketStatus,
    Punishment,
    PunishmentStatus,
    PunishmentType,
)
from app.services.audit import AuditService


class GameTicketService:
    def __init__(
        self,
        db: AsyncSession,
        redis: Redis,
        settings: Settings,
        audit: AuditService,
    ) -> None:
        self._db = db
        self._redis = redis
        self._settings = settings
        self._audit = audit

    def _redis_key(self, ticket_hash: str) -> str:
        return f"ticket:{ticket_hash}"

    async def _assert_not_game_blocked(self, account_id: UUID) -> None:
        now = utcnow()
        rows = (
            await self._db.scalars(
                select(Punishment).where(
                    Punishment.account_id == account_id,
                    Punishment.status == PunishmentStatus.ACTIVE,
                    Punishment.type.in_([PunishmentType[t] for t in GAME_BLOCKING_PUNISHMENT_TYPES]),
                )
            )
        ).all()
        for p in rows:
            if p.expires_at and ensure_utc(p.expires_at) <= now:
                p.status = PunishmentStatus.EXPIRED
                continue
            raise AppError(
                ACCOUNT_PUNISHED,
                "Conta com punição ativa que impede o jogo.",
                status_code=403,
                metadata={
                    "type": p.type.value,
                    "reason": p.reason,
                    "expiresAt": p.expires_at.isoformat() if p.expires_at else None,
                },
            )
        await self._db.flush()

    async def issue(
        self,
        *,
        account_id: UUID,
        character_id: UUID,
        ip_hash: str | None,
    ) -> tuple[str, GameTicket]:
        character = await self._db.get(Character, character_id)
        if (
            character is None
            or character.account_id != account_id
            or character.status != CharacterStatus.active
        ):
            raise AppError(CHARACTER_NOT_FOUND, "Personagem não encontrado.", status_code=404)

        await self._assert_not_game_blocked(account_id)

        # single-session: kick hint via presence (Fase 3 registry)
        presence = await self._redis.get(f"presence:character:{character_id}")
        if presence:
            await self._redis.set(f"kick_request:{character_id}", "1", ex=30)

        ticket_plain = generate_game_ticket()
        ticket_hash = sha256_hex(ticket_plain)
        now = utcnow()
        expires = now + timedelta(seconds=self._settings.game_ticket_ttl_seconds)

        record = GameTicket(
            id=new_uuid7(),
            account_id=account_id,
            character_id=character_id,
            ticket_hash=ticket_hash,
            status=GameTicketStatus.pending,
            created_at=now,
            expires_at=expires,
            server_id=self._settings.game_server_id,
        )
        self._db.add(record)

        payload = json.dumps(
            {
                "accountId": str(account_id),
                "characterId": str(character_id),
                "serverId": self._settings.game_server_id,
                "ticketRowId": str(record.id),
            }
        )
        ok = await self._redis.set(
            self._redis_key(ticket_hash),
            payload,
            ex=self._settings.game_ticket_ttl_seconds,
            nx=True,
        )
        if not ok:
            raise AppError(TICKET_INVALID, "Falha ao emitir ticket.", status_code=500)

        await self._audit.log(
            event_type="ticket_issued",
            result="success",
            account_id=account_id,
            character_id=character_id,
            ip_hash=ip_hash,
            metadata={"hash_prefix": ticket_hash[:8], "serverId": self._settings.game_server_id},
        )
        await self._db.commit()
        return ticket_plain, record

    async def resolve_master_session(
        self, ticket_plain: str, server_id: str
    ) -> tuple[Account, Character, int]:
        """
        Contrato SkyMP Login: GET /sessions/{ticket}.

        - Ticket pending: consome normalmente.
        - Ticket já consumido (reconnect após crash/restart do game server):
          revalida e devolve o mesmo profileId dentro da janela de graça.
        - Internal /tickets/consume permanece single-use estrito.
        """
        if not ticket_plain or not server_id:
            raise AppError(TICKET_INVALID, "Ticket inválido.", status_code=404)

        ticket_hash = sha256_hex(ticket_plain)
        existing = await self._db.scalar(select(GameTicket).where(GameTicket.ticket_hash == ticket_hash))
        pending_in_redis = await self._redis.get(self._redis_key(ticket_hash))

        if pending_in_redis is not None or (
            existing is not None and existing.status == GameTicketStatus.pending
        ):
            return await self.consume(ticket_plain, server_id)

        if existing is None:
            await self._audit.log(event_type="ticket_invalid", result="failure", metadata={"reason": "unknown"})
            await self._db.commit()
            raise AppError(TICKET_INVALID, "Ticket inválido.", status_code=404)

        if existing.status == GameTicketStatus.consumed:
            grace = timedelta(seconds=max(300, self._settings.game_ticket_ttl_seconds * 120))
            consumed_at = ensure_utc(existing.consumed_at) if existing.consumed_at else None
            if consumed_at is None or consumed_at + grace < utcnow():
                raise AppError(TICKET_EXPIRED, "Sessão expirada. Entre novamente pelo launcher.", status_code=404)
            if existing.server_id and existing.server_id != server_id:
                raise AppError(SERVER_NOT_AUTHORIZED, "Servidor não autorizado para este ticket.", status_code=403)

            account = await self._db.get(Account, existing.account_id)
            character = await self._db.get(Character, existing.character_id)
            if account is None or character is None:
                raise AppError(TICKET_INVALID, "Ticket inválido.", status_code=404)

            await self._assert_not_game_blocked(account.id)
            profile_id = await self.allocate_profile(character.id, server_id)
            character.last_played_at = utcnow()

            await self._redis.set(
                f"presence:character:{character.id}",
                json.dumps({"accountId": str(account.id), "serverId": server_id}),
                ex=300,
            )
            await self._redis.set(
                f"presence:user:{account.id}",
                json.dumps({"characterId": str(character.id), "serverId": server_id}),
                ex=300,
            )
            await self._db.commit()
            return account, character, profile_id

        if ensure_utc(existing.expires_at) < utcnow() or existing.status == GameTicketStatus.expired:
            existing.status = GameTicketStatus.expired
            await self._db.commit()
            raise AppError(TICKET_EXPIRED, "Ticket expirado.", status_code=404)

        raise AppError(TICKET_INVALID, "Ticket inválido.", status_code=404)

    async def consume(self, ticket_plain: str, server_id: str) -> tuple[Account, Character, int]:
        if not ticket_plain or not server_id:
            raise AppError(TICKET_INVALID, "Ticket inválido.", status_code=400)

        ticket_hash = sha256_hex(ticket_plain)
        raw = await self._redis.getdel(self._redis_key(ticket_hash))
        if raw is None:
            # verificar se já consumido
            existing = await self._db.scalar(select(GameTicket).where(GameTicket.ticket_hash == ticket_hash))
            if existing is None:
                await self._audit.log(event_type="ticket_invalid", result="failure", metadata={"reason": "unknown"})
                await self._db.commit()
                raise AppError(TICKET_INVALID, "Ticket inválido.", status_code=404)
            if existing.status == GameTicketStatus.consumed:
                raise AppError(TICKET_ALREADY_USED, "Ticket já utilizado.", status_code=409)
            if ensure_utc(existing.expires_at) < utcnow() or existing.status == GameTicketStatus.expired:
                existing.status = GameTicketStatus.expired
                await self._db.commit()
                raise AppError(TICKET_EXPIRED, "Ticket expirado.", status_code=410)
            raise AppError(TICKET_INVALID, "Ticket inválido.", status_code=404)

        data = json.loads(raw)
        if data.get("serverId") != server_id:
            # devolve ao redis? não — invalidar
            record = await self._db.scalar(select(GameTicket).where(GameTicket.ticket_hash == ticket_hash))
            if record:
                record.status = GameTicketStatus.invalidated
            await self._audit.log(
                event_type="ticket_invalid",
                result="failure",
                metadata={"reason": "server_mismatch"},
            )
            await self._db.commit()
            raise AppError(SERVER_NOT_AUTHORIZED, "Servidor não autorizado para este ticket.", status_code=403)

        record = await self._db.scalar(select(GameTicket).where(GameTicket.ticket_hash == ticket_hash))
        if record is None:
            raise AppError(TICKET_INVALID, "Ticket inválido.", status_code=404)
        if record.status != GameTicketStatus.pending:
            raise AppError(TICKET_ALREADY_USED, "Ticket já utilizado.", status_code=409)
        if ensure_utc(record.expires_at) < utcnow():
            record.status = GameTicketStatus.expired
            await self._db.commit()
            raise AppError(TICKET_EXPIRED, "Ticket expirado.", status_code=410)

        record.status = GameTicketStatus.consumed
        record.consumed_at = utcnow()

        account = await self._db.get(Account, record.account_id)
        character = await self._db.get(Character, record.character_id)
        if account is None or character is None:
            raise AppError(TICKET_INVALID, "Ticket inválido.", status_code=404)

        try:
            await self._assert_not_game_blocked(account.id)
        except AppError:
            record.status = GameTicketStatus.invalidated
            await self._db.commit()
            raise

        profile_id = await self.allocate_profile(character.id, server_id)
        character.last_played_at = utcnow()

        # presença
        await self._redis.set(
            f"presence:character:{character.id}",
            json.dumps({"accountId": str(account.id), "serverId": server_id}),
            ex=300,
        )
        await self._redis.set(
            f"presence:user:{account.id}",
            json.dumps({"characterId": str(character.id), "serverId": server_id}),
            ex=300,
        )

        await self._audit.log(
            event_type="ticket_consumed",
            result="success",
            account_id=account.id,
            character_id=character.id,
            metadata={"hash_prefix": ticket_hash[:8], "profileId": profile_id},
        )
        await self._db.commit()
        return account, character, profile_id

    async def allocate_profile(self, character_id: UUID, server_id: str) -> int:
        existing = await self._db.scalar(
            select(EngineProfile).where(EngineProfile.character_id == character_id)
        )
        if existing:
            return int(existing.profile_id)

        profile = EngineProfile(character_id=character_id, server_id=server_id, created_at=utcnow())
        self._db.add(profile)
        await self._db.flush()
        return int(profile.profile_id)

    async def allocate_profile_committed(self, character_id: UUID, server_id: str) -> int:
        profile_id = await self.allocate_profile(character_id, server_id)
        await self._db.commit()
        return profile_id

    async def lookup_profile(self, profile_id: int) -> tuple[Account, Character]:
        profile = await self._db.get(EngineProfile, profile_id)
        if profile is None:
            raise AppError(CHARACTER_NOT_FOUND, "Perfil de engine não encontrado.", status_code=404)
        character = await self._db.get(Character, profile.character_id)
        if character is None:
            raise AppError(CHARACTER_NOT_FOUND, "Personagem não encontrado.", status_code=404)
        account = await self._db.get(Account, character.account_id)
        if account is None:
            raise AppError(CHARACTER_NOT_FOUND, "Conta não encontrada.", status_code=404)
        return account, character
