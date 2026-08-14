"""Estados e razões do Trade System."""

from __future__ import annotations

from enum import StrEnum


class TradeSessionState(StrEnum):
    PENDING = "PENDING"
    NEGOTIATING = "NEGOTIATING"
    SETTLING = "SETTLING"
    COMPLETED = "COMPLETED"
    CANCELLED = "CANCELLED"
    EXPIRED = "EXPIRED"
    FAILED = "FAILED"


ACTIVE_TRADE_STATES = frozenset(
    {
        TradeSessionState.PENDING,
        TradeSessionState.NEGOTIATING,
        TradeSessionState.SETTLING,
    }
)

TERMINAL_TRADE_STATES = frozenset(
    {
        TradeSessionState.COMPLETED,
        TradeSessionState.CANCELLED,
        TradeSessionState.EXPIRED,
        TradeSessionState.FAILED,
    }
)


class TradeCancelReason(StrEnum):
    DECLINED = "DECLINED"
    CANCELLED_BY_PARTICIPANT = "CANCELLED_BY_PARTICIPANT"
    DISCONNECT = "DISCONNECT"
    EXPIRED = "EXPIRED"
    SETTLEMENT_FAILED = "SETTLEMENT_FAILED"
    RECOVERY = "RECOVERY"
    INVITE_UNDELIVERED = "INVITE_UNDELIVERED"
    SUPERSEDED = "SUPERSEDED"
