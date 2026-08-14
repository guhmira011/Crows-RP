"""Estados e papéis do Party System."""

from __future__ import annotations

from enum import StrEnum


class PartyStatus(StrEnum):
    ACTIVE = "ACTIVE"
    DISBANDED = "DISBANDED"


class PartyMemberRole(StrEnum):
    LEADER = "LEADER"
    MEMBER = "MEMBER"


class PartyInviteStatus(StrEnum):
    PENDING = "PENDING"
    ACCEPTED = "ACCEPTED"
    DECLINED = "DECLINED"
    EXPIRED = "EXPIRED"
    CANCELLED = "CANCELLED"


class XpSourceKind(StrEnum):
    """Fontes elegíveis a share. Só COMBAT/KILL nesta fase."""

    KILL = "KILL"
