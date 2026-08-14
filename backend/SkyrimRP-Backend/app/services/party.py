"""PartyService — autoridade de grupo, convites, cache e lookup de combate."""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from datetime import timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.core.ids import new_uuid7
from app.core.security_utils import ensure_utc, utcnow
from app.domain.party.enums import PartyInviteStatus, PartyMemberRole, PartyStatus
from app.domain.party.errors import (
    PARTY_ALREADY_MEMBER,
    PARTY_CANNOT_KICK_SELF,
    PARTY_CANNOT_PROMOTE_SELF,
    PARTY_FULL,
    PARTY_INVITE_EXPIRED,
    PARTY_INVITE_INVALID,
    PARTY_INVITE_NOT_FOUND,
    PARTY_INVITE_PENDING,
    PARTY_NOT_FOUND,
    PARTY_NOT_LEADER,
    PARTY_NOT_MEMBER,
    PARTY_SELF_DENIED,
    PARTY_TARGET_IN_OTHER,
    PARTY_TARGET_NOT_FOUND,
    PARTY_TARGET_OFFLINE,
    PartyError,
)
from app.models import Character
from app.models.party import PartyInviteRow, PartyMemberRow, PartyRow
from app.schemas.party import PartyInviteView, PartyMemberView, PartySnapshotResponse
from app.services.audit import AuditService

logger = logging.getLogger(__name__)

MEMBER_CACHE_PREFIX = "party:member:"
CELL_CACHE_PREFIX = "party:cell:"
PARTY_CACHE_PREFIX = "party:id:"
CACHE_TTL_SECONDS = 600
CELL_TTL_SECONDS = 600


def _presence_dict(raw: Any) -> dict[str, Any]:
    if not raw:
        return {}
    try:
        text = raw.decode() if isinstance(raw, bytes) else str(raw)
        parsed = json.loads(text)
        return parsed if isinstance(parsed, dict) else {}
    except (TypeError, ValueError, json.JSONDecodeError):
        return {}


async def merge_character_presence(
    redis: Any,
    character_id: UUID,
    fields: dict[str, Any],
    *,
    ttl: int = 600,
) -> None:
    """Atualiza presence sem apagar cellDesc (character-ready/inventory sync)."""
    if redis is None or character_id is None:
        return
    key = f"presence:character:{character_id}"
    try:
        payload = _presence_dict(await redis.get(key))
        for name, value in fields.items():
            if value is not None:
                payload[name] = value
        await redis.set(key, json.dumps(payload), ex=ttl)
    except Exception:  # noqa: BLE001
        logger.debug("presence merge failed character=%s", character_id, exc_info=True)


@dataclass(slots=True)
class EligibleMember:
    character_id: UUID
    joined_at: Any
    online: bool
    cell_desc: str | None


class PartyService:
    def __init__(
        self,
        db: AsyncSession,
        redis: Any | None = None,
        *,
        settings: Settings | None = None,
        audit: AuditService | None = None,
    ) -> None:
        self._db = db
        self._redis = redis
        self._settings = settings or get_settings()
        self._audit = audit

    @property
    def max_members(self) -> int:
        return int(getattr(self._settings, "party_max_members", 5) or 5)

    @property
    def invite_timeout_seconds(self) -> int:
        return int(getattr(self._settings, "party_invite_timeout_seconds", 30) or 30)

    @property
    def require_same_cell(self) -> bool:
        return bool(getattr(self._settings, "party_xp_require_same_cell", True))

    def _normalize_cell(self, value: str | None) -> str | None:
        if not value:
            return None
        text = str(value).strip().lower()
        if not text:
            return None
        if ":" in text:
            form_part, plugin = text.split(":", 1)
            form_part = form_part[2:] if form_part.startswith("0x") else form_part
            try:
                return f"{int(form_part, 16):x}:{plugin.strip()}"
            except ValueError:
                return text
        return text

    async def is_online(self, character_id: UUID) -> bool:
        if self._redis is None:
            return False
        try:
            raw = await self._redis.get(f"presence:character:{character_id}")
            return bool(raw)
        except Exception:  # noqa: BLE001
            return False

    async def record_cell(self, character_id: UUID, cell_desc: str | None) -> None:
        if self._redis is None:
            return
        norm = self._normalize_cell(cell_desc)
        if not norm:
            return
        try:
            await self._redis.set(f"{CELL_CACHE_PREFIX}{character_id}", norm, ex=CELL_TTL_SECONDS)
            raw = await self._redis.get(f"presence:character:{character_id}")
            payload: dict[str, Any] = {}
            if raw:
                payload = _presence_dict(raw)
            payload["cellDesc"] = norm
            await self._redis.set(
                f"presence:character:{character_id}",
                json.dumps(payload),
                ex=600,
            )
        except Exception:  # noqa: BLE001
            logger.debug("party cell cache write failed", exc_info=True)

    async def _cell_of(self, character_id: UUID) -> str | None:
        if self._redis is None:
            return None
        try:
            raw = await self._redis.get(f"{CELL_CACHE_PREFIX}{character_id}")
            if raw:
                text = raw.decode() if isinstance(raw, bytes) else str(raw)
                return self._normalize_cell(text)
            pres = await self._redis.get(f"presence:character:{character_id}")
            if not pres:
                return None
            text = pres.decode() if isinstance(pres, bytes) else str(pres)
            data = json.loads(text)
            if isinstance(data, dict):
                return self._normalize_cell(str(data.get("cellDesc") or ""))
        except Exception:  # noqa: BLE001
            return None
        return None

    async def _cache_membership(self, character_id: UUID, party_id: UUID | None) -> None:
        if self._redis is None:
            return
        key = f"{MEMBER_CACHE_PREFIX}{character_id}"
        try:
            if party_id is None:
                await self._redis.delete(key)
            else:
                await self._redis.set(key, str(party_id), ex=CACHE_TTL_SECONDS)
        except Exception:  # noqa: BLE001
            logger.debug("party membership cache write failed", exc_info=True)

    async def _refresh_party_cache(self, party: PartyRow | None, members: list[PartyMemberRow]) -> None:
        if self._redis is None:
            return
        if party is None or party.status != PartyStatus.ACTIVE:
            return
        try:
            payload = json.dumps(
                {
                    "partyId": str(party.id),
                    "leaderCharacterId": str(party.leader_character_id),
                    "members": [
                        {
                            "characterId": str(m.character_id),
                            "role": m.role,
                            "joinedAt": m.joined_at.isoformat() if m.joined_at else None,
                        }
                        for m in members
                    ],
                }
            )
            await self._redis.set(f"{PARTY_CACHE_PREFIX}{party.id}", payload, ex=CACHE_TTL_SECONDS)
            for m in members:
                await self._cache_membership(m.character_id, party.id)
        except Exception:  # noqa: BLE001
            logger.debug("party cache refresh failed", exc_info=True)

    async def get_party_id(self, character_id: UUID) -> UUID | None:
        if self._redis is not None:
            try:
                raw = await self._redis.get(f"{MEMBER_CACHE_PREFIX}{character_id}")
                if raw:
                    text = raw.decode() if isinstance(raw, bytes) else str(raw)
                    return UUID(text)
            except Exception:  # noqa: BLE001
                pass
        row = await self._membership(character_id)
        if row is None:
            await self._cache_membership(character_id, None)
            return None
        await self._cache_membership(character_id, row.party_id)
        return row.party_id

    async def are_party_members(self, character_a: UUID, character_b: UUID) -> bool:
        if character_a == character_b:
            return False
        a = await self.get_party_id(character_a)
        if a is None:
            return False
        b = await self.get_party_id(character_b)
        return b is not None and a == b

    async def _membership(self, character_id: UUID) -> PartyMemberRow | None:
        return await self._db.scalar(
            select(PartyMemberRow).where(PartyMemberRow.character_id == character_id)
        )

    async def _lock_membership(self, character_id: UUID) -> PartyMemberRow | None:
        return await self._db.scalar(
            select(PartyMemberRow)
            .where(PartyMemberRow.character_id == character_id)
            .with_for_update()
        )

    async def _active_party(self, party_id: UUID) -> PartyRow:
        party = await self._db.get(PartyRow, party_id)
        if party is None or party.status != PartyStatus.ACTIVE:
            raise PartyError(PARTY_NOT_FOUND, "Party não encontrada.")
        return party

    async def _members(self, party_id: UUID) -> list[PartyMemberRow]:
        rows = list(
            await self._db.scalars(
                select(PartyMemberRow)
                .where(PartyMemberRow.party_id == party_id)
                .order_by(PartyMemberRow.joined_at.asc())
            )
        )
        return rows

    async def expire_stale(self) -> int:
        now = utcnow()
        rows = list(
            await self._db.scalars(
                select(PartyInviteRow).where(
                    PartyInviteRow.status == PartyInviteStatus.PENDING,
                )
            )
        )
        expired = 0
        for row in rows:
            if ensure_utc(row.expires_at) <= now:
                row.status = PartyInviteStatus.EXPIRED
                row.resolved_at = now
                expired += 1
        if expired:
            await self._db.flush()
            logger.info("party_invite_expired count=%s", expired)
        return expired

    async def invite(
        self,
        inviter_id: UUID,
        invited_id: UUID,
        *,
        require_online: bool = True,
    ) -> PartySnapshotResponse:
        await self.expire_stale()
        if inviter_id == invited_id:
            raise PartyError(PARTY_SELF_DENIED, "Não é possível convidar a si mesmo.")
        invited = await self._db.get(Character, invited_id)
        if invited is None:
            raise PartyError(PARTY_TARGET_NOT_FOUND, "Personagem alvo não encontrado.")
        if require_online and not await self.is_online(invited_id):
            raise PartyError(PARTY_TARGET_OFFLINE, "O jogador precisa estar online.")

        inviter_mem = await self._lock_membership(inviter_id)
        invited_mem = await self._lock_membership(invited_id)
        if invited_mem is not None:
            raise PartyError(PARTY_TARGET_IN_OTHER, "O jogador já está em um grupo.")

        party: PartyRow | None = None
        if inviter_mem is not None:
            party = await self._active_party(inviter_mem.party_id)
            if inviter_mem.role != PartyMemberRole.LEADER:
                raise PartyError(PARTY_NOT_LEADER, "Apenas o líder pode convidar.")
            members = await self._members(party.id)
            if len(members) >= self.max_members:
                raise PartyError(PARTY_FULL, "O grupo está cheio.")

        existing = await self._db.scalar(
            select(PartyInviteRow).where(
                PartyInviteRow.invited_character_id == invited_id,
                PartyInviteRow.status == PartyInviteStatus.PENDING,
            )
        )
        if existing is not None:
            raise PartyError(PARTY_INVITE_PENDING, "Já existe um convite pendente para este jogador.")

        now = utcnow()
        row = PartyInviteRow(
            id=new_uuid7(),
            party_id=party.id if party else None,
            inviter_character_id=inviter_id,
            invited_character_id=invited_id,
            status=PartyInviteStatus.PENDING,
            created_at=now,
            expires_at=now + timedelta(seconds=self.invite_timeout_seconds),
        )
        self._db.add(row)
        await self._db.flush()
        logger.info(
            "party_invite_created invite=%s inviter=%s invited=%s party=%s",
            row.id,
            inviter_id,
            invited_id,
            party.id if party else None,
        )
        return await self.snapshot(invited_id, pending_override=row)

    async def accept(self, invite_id: UUID, character_id: UUID) -> PartySnapshotResponse:
        await self.expire_stale()
        invite = await self._db.scalar(
            select(PartyInviteRow).where(PartyInviteRow.id == invite_id).with_for_update()
        )
        if invite is None:
            raise PartyError(PARTY_INVITE_NOT_FOUND, "Convite não encontrado.")
        if invite.invited_character_id != character_id:
            raise PartyError(PARTY_INVITE_INVALID, "Este convite não pertence a você.")
        if invite.status == PartyInviteStatus.EXPIRED:
            raise PartyError(PARTY_INVITE_EXPIRED, "Convite expirado.")
        if invite.status != PartyInviteStatus.PENDING:
            raise PartyError(PARTY_INVITE_INVALID, "Convite já foi resolvido.")
        if ensure_utc(invite.expires_at) <= utcnow():
            invite.status = PartyInviteStatus.EXPIRED
            invite.resolved_at = utcnow()
            await self._db.flush()
            raise PartyError(PARTY_INVITE_EXPIRED, "Convite expirado.")

        invited_mem = await self._lock_membership(character_id)
        inviter_mem = await self._lock_membership(invite.inviter_character_id)
        if invited_mem is not None:
            invite.status = PartyInviteStatus.CANCELLED
            invite.resolved_at = utcnow()
            await self._db.flush()
            raise PartyError(PARTY_ALREADY_MEMBER, "Você já está em um grupo.")

        now = utcnow()
        if inviter_mem is not None:
            party = await self._active_party(inviter_mem.party_id)
            if inviter_mem.role != PartyMemberRole.LEADER:
                raise PartyError(PARTY_NOT_LEADER, "O convite não é mais válido.")
            members = await self._members(party.id)
            if len(members) >= self.max_members:
                raise PartyError(PARTY_FULL, "O grupo está cheio.")
            self._db.add(
                PartyMemberRow(
                    id=new_uuid7(),
                    party_id=party.id,
                    character_id=character_id,
                    role=PartyMemberRole.MEMBER,
                    joined_at=now,
                )
            )
            invite.party_id = party.id
        else:
            party = PartyRow(
                id=new_uuid7(),
                leader_character_id=invite.inviter_character_id,
                status=PartyStatus.ACTIVE,
                created_at=now,
                updated_at=now,
            )
            self._db.add(party)
            await self._db.flush()
            self._db.add(
                PartyMemberRow(
                    id=new_uuid7(),
                    party_id=party.id,
                    character_id=invite.inviter_character_id,
                    role=PartyMemberRole.LEADER,
                    joined_at=now,
                )
            )
            self._db.add(
                PartyMemberRow(
                    id=new_uuid7(),
                    party_id=party.id,
                    character_id=character_id,
                    role=PartyMemberRole.MEMBER,
                    joined_at=now,
                )
            )
            invite.party_id = party.id
            logger.info("party_created party=%s leader=%s", party.id, invite.inviter_character_id)

        invite.status = PartyInviteStatus.ACCEPTED
        invite.resolved_at = now
        await self._cancel_other_pending(character_id, keep_id=invite.id)
        await self._cancel_other_pending(invite.inviter_character_id, keep_id=invite.id)
        await self._db.flush()
        members = await self._members(party.id)
        await self._refresh_party_cache(party, members)
        logger.info(
            "party_invite_accepted invite=%s party=%s member=%s",
            invite.id,
            party.id,
            character_id,
        )
        logger.info("party_member_joined party=%s character=%s", party.id, character_id)
        return await self.snapshot(character_id)

    async def decline(self, invite_id: UUID, character_id: UUID) -> PartySnapshotResponse:
        await self.expire_stale()
        invite = await self._db.scalar(
            select(PartyInviteRow).where(PartyInviteRow.id == invite_id).with_for_update()
        )
        if invite is None:
            raise PartyError(PARTY_INVITE_NOT_FOUND, "Convite não encontrado.")
        if invite.invited_character_id != character_id:
            raise PartyError(PARTY_INVITE_INVALID, "Este convite não pertence a você.")
        if invite.status != PartyInviteStatus.PENDING:
            raise PartyError(PARTY_INVITE_INVALID, "Convite já foi resolvido.")
        invite.status = PartyInviteStatus.DECLINED
        invite.resolved_at = utcnow()
        await self._db.flush()
        logger.info("party_invite_declined invite=%s character=%s", invite.id, character_id)
        return await self.snapshot(character_id)

    async def leave(self, character_id: UUID) -> PartySnapshotResponse:
        mem = await self._lock_membership(character_id)
        if mem is None:
            raise PartyError(PARTY_NOT_MEMBER, "Você não está em um grupo.")
        party = await self._active_party(mem.party_id)
        was_leader = mem.role == PartyMemberRole.LEADER
        await self._db.delete(mem)
        await self._db.flush()
        await self._cache_membership(character_id, None)
        remaining = await self._members(party.id)
        logger.info("party_member_left party=%s character=%s", party.id, character_id)
        if not remaining:
            await self._disband(party, reason="empty")
            return await self.snapshot(character_id)
        if was_leader:
            await self._transfer_leader(party, remaining)
        await self._refresh_party_cache(party, remaining)
        return await self.snapshot(character_id)

    async def kick(self, leader_id: UUID, target_id: UUID) -> PartySnapshotResponse:
        if leader_id == target_id:
            raise PartyError(PARTY_CANNOT_KICK_SELF, "Use sair do grupo para se remover.")
        leader_mem = await self._lock_membership(leader_id)
        if leader_mem is None or leader_mem.role != PartyMemberRole.LEADER:
            raise PartyError(PARTY_NOT_LEADER, "Apenas o líder pode expulsar.")
        target_mem = await self._lock_membership(target_id)
        if target_mem is None or target_mem.party_id != leader_mem.party_id:
            raise PartyError(PARTY_NOT_MEMBER, "O alvo não está neste grupo.")
        party = await self._active_party(leader_mem.party_id)
        await self._db.delete(target_mem)
        await self._db.flush()
        await self._cache_membership(target_id, None)
        remaining = await self._members(party.id)
        await self._refresh_party_cache(party, remaining)
        logger.info("party_member_kicked party=%s character=%s by=%s", party.id, target_id, leader_id)
        if self._audit:
            await self._audit.log(
                event_type="party_member_kicked",
                result="ok",
                character_id=leader_id,
                metadata={"partyId": str(party.id), "targetCharacterId": str(target_id)},
            )
        return await self.snapshot(leader_id)

    async def promote(self, leader_id: UUID, target_id: UUID) -> PartySnapshotResponse:
        if leader_id == target_id:
            raise PartyError(PARTY_CANNOT_PROMOTE_SELF, "Você já é o líder.")
        leader_mem = await self._lock_membership(leader_id)
        if leader_mem is None or leader_mem.role != PartyMemberRole.LEADER:
            raise PartyError(PARTY_NOT_LEADER, "Apenas o líder pode promover.")
        target_mem = await self._lock_membership(target_id)
        if target_mem is None or target_mem.party_id != leader_mem.party_id:
            raise PartyError(PARTY_NOT_MEMBER, "O alvo não está neste grupo.")
        party = await self._active_party(leader_mem.party_id)
        leader_mem.role = PartyMemberRole.MEMBER
        target_mem.role = PartyMemberRole.LEADER
        party.leader_character_id = target_id
        party.updated_at = utcnow()
        await self._db.flush()
        remaining = await self._members(party.id)
        await self._refresh_party_cache(party, remaining)
        logger.info("party_leader_changed party=%s from=%s to=%s", party.id, leader_id, target_id)
        if self._audit:
            await self._audit.log(
                event_type="party_leader_changed",
                result="ok",
                character_id=leader_id,
                metadata={"partyId": str(party.id), "newLeaderId": str(target_id)},
            )
        return await self.snapshot(leader_id)

    async def disband(self, leader_id: UUID) -> PartySnapshotResponse:
        leader_mem = await self._lock_membership(leader_id)
        if leader_mem is None or leader_mem.role != PartyMemberRole.LEADER:
            raise PartyError(PARTY_NOT_LEADER, "Apenas o líder pode dissolver o grupo.")
        party = await self._active_party(leader_mem.party_id)
        await self._disband(party, reason="leader")
        if self._audit:
            await self._audit.log(
                event_type="party_disbanded",
                result="ok",
                character_id=leader_id,
                metadata={"partyId": str(party.id)},
            )
        return await self.snapshot(leader_id)

    async def _cancel_other_pending(self, character_id: UUID, *, keep_id: UUID | None = None) -> None:
        rows = list(
            await self._db.scalars(
                select(PartyInviteRow).where(
                    PartyInviteRow.invited_character_id == character_id,
                    PartyInviteRow.status == PartyInviteStatus.PENDING,
                )
            )
        )
        now = utcnow()
        for row in rows:
            if keep_id is not None and row.id == keep_id:
                continue
            row.status = PartyInviteStatus.CANCELLED
            row.resolved_at = now

    async def _disband(self, party: PartyRow, *, reason: str) -> None:
        members = await self._members(party.id)
        for m in members:
            await self._db.delete(m)
            await self._cache_membership(m.character_id, None)
        pending = list(
            await self._db.scalars(
                select(PartyInviteRow).where(
                    PartyInviteRow.party_id == party.id,
                    PartyInviteRow.status == PartyInviteStatus.PENDING,
                )
            )
        )
        now = utcnow()
        for inv in pending:
            inv.status = PartyInviteStatus.CANCELLED
            inv.resolved_at = now
        party.status = PartyStatus.DISBANDED
        party.disbanded_at = now
        party.updated_at = now
        await self._db.flush()
        if self._redis is not None:
            try:
                await self._redis.delete(f"{PARTY_CACHE_PREFIX}{party.id}")
            except Exception:  # noqa: BLE001
                pass
        logger.info("party_disbanded party=%s reason=%s", party.id, reason)

    async def _transfer_leader(self, party: PartyRow, remaining: list[PartyMemberRow]) -> None:
        if not remaining:
            return
        online_first: list[PartyMemberRow] = []
        offline: list[PartyMemberRow] = []
        for m in remaining:
            if await self.is_online(m.character_id):
                online_first.append(m)
            else:
                offline.append(m)
        chosen = (online_first or offline)[0]
        for m in remaining:
            m.role = PartyMemberRole.LEADER if m.character_id == chosen.character_id else PartyMemberRole.MEMBER
        party.leader_character_id = chosen.character_id
        party.updated_at = utcnow()
        await self._db.flush()
        logger.info("party_leader_changed party=%s to=%s reason=auto", party.id, chosen.character_id)

    async def snapshot(
        self,
        character_id: UUID,
        *,
        pending_override: PartyInviteRow | None = None,
    ) -> PartySnapshotResponse:
        mem = await self._membership(character_id)
        pending = pending_override
        if pending is None:
            pending = await self._db.scalar(
                select(PartyInviteRow)
                .where(
                    PartyInviteRow.invited_character_id == character_id,
                    PartyInviteRow.status == PartyInviteStatus.PENDING,
                )
                .order_by(PartyInviteRow.created_at.desc())
            )
        invite_view = None
        if pending is not None and pending.status == PartyInviteStatus.PENDING:
            inviter = await self._db.get(Character, pending.inviter_character_id)
            invite_view = PartyInviteView(
                inviteId=pending.id,
                inviterCharacterId=pending.inviter_character_id,
                inviterName=inviter.name if inviter else "Jogador",
                invitedCharacterId=pending.invited_character_id,
                expiresAt=pending.expires_at,
                status=pending.status,
            )
        if mem is None:
            return PartySnapshotResponse(
                viewerCharacterId=character_id,
                pendingInvite=invite_view,
            )
        party = await self._db.get(PartyRow, mem.party_id)
        if party is None or party.status != PartyStatus.ACTIVE:
            return PartySnapshotResponse(
                viewerCharacterId=character_id,
                pendingInvite=invite_view,
            )
        members = await self._members(party.id)
        ids = [m.character_id for m in members]
        chars = {
            c.id: c
            for c in (
                await self._db.scalars(select(Character).where(Character.id.in_(ids)))
            ).all()
        }
        views: list[PartyMemberView] = []
        for m in members:
            ch = chars.get(m.character_id)
            views.append(
                PartyMemberView(
                    characterId=m.character_id,
                    displayName=ch.name if ch else "Jogador",
                    role=m.role,
                    online=await self.is_online(m.character_id),
                    joinedAt=m.joined_at,
                )
            )
        return PartySnapshotResponse(
            partyId=party.id,
            leaderCharacterId=party.leader_character_id,
            status=party.status,
            members=views,
            pendingInvite=invite_view,
            viewerCharacterId=character_id,
        )

    async def get_eligible_xp_members(
        self,
        killer_character_id: UUID,
        cell_desc: str | None,
    ) -> list[UUID]:
        party_id = await self.get_party_id(killer_character_id)
        if party_id is None:
            return [killer_character_id]
        members = await self._members(party_id)
        event_cell = self._normalize_cell(cell_desc)
        eligible: list[UUID] = []
        for m in members:
            if m.character_id == killer_character_id:
                eligible.append(m.character_id)
                continue
            if not await self.is_online(m.character_id):
                logger.info(
                    "party xp skip character=%s reason=offline killer=%s",
                    m.character_id,
                    killer_character_id,
                )
                continue
            if self.require_same_cell:
                member_cell = await self._cell_of(m.character_id)
                # Só exclui quando as DUAS células são conhecidas e diferentes.
                # Célula ausente (presence sem worldOrCellDesc, TTL, overwrite) não
                # pode zerar o share de dungeon — o membro online permanece elegível.
                if event_cell and member_cell and member_cell != event_cell:
                    logger.info(
                        "party xp skip character=%s reason=cell event=%s member=%s",
                        m.character_id,
                        event_cell,
                        member_cell,
                    )
                    continue
            eligible.append(m.character_id)
        if killer_character_id not in eligible:
            eligible.insert(0, killer_character_id)
        logger.info(
            "party xp eligible killer=%s n=%s cell=%s ids=%s",
            killer_character_id,
            len(eligible),
            event_cell,
            [str(cid) for cid in eligible],
        )
        return eligible
