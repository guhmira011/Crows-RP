from __future__ import annotations

from typing import Any


class AppError(Exception):
    def __init__(
        self,
        code: str,
        message: str,
        status_code: int = 400,
        metadata: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.metadata = metadata


INVALID_CREDENTIALS = "INVALID_CREDENTIALS"
ACCOUNT_DISABLED = "ACCOUNT_DISABLED"
ACCOUNT_BANNED = "ACCOUNT_BANNED"
ACCOUNT_LOCKED = "ACCOUNT_LOCKED"
TOKEN_EXPIRED = "TOKEN_EXPIRED"
TOKEN_REVOKED = "TOKEN_REVOKED"
CHARACTER_NOT_FOUND = "CHARACTER_NOT_FOUND"
CHARACTER_LIMIT_REACHED = "CHARACTER_LIMIT_REACHED"
TICKET_INVALID = "TICKET_INVALID"
TICKET_EXPIRED = "TICKET_EXPIRED"
TICKET_ALREADY_USED = "TICKET_ALREADY_USED"
SERVER_NOT_AUTHORIZED = "SERVER_NOT_AUTHORIZED"
RATE_LIMITED = "RATE_LIMITED"
VALIDATION_ERROR = "VALIDATION_ERROR"
CONFLICT = "CONFLICT"
