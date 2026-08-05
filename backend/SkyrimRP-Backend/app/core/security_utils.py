from __future__ import annotations

import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID

import jwt

from app.core.config import Settings


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def sha256_hex(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def hash_ip(ip: str | None) -> str | None:
    if not ip:
        return None
    return sha256_hex(ip.strip())


def hash_user_agent(ua: str | None) -> str | None:
    if not ua:
        return None
    return sha256_hex(ua.strip())


def generate_refresh_token() -> str:
    return secrets.token_urlsafe(48)


def generate_game_ticket() -> str:
    """32 bytes CSPRNG → Base64URL sem padding."""
    return secrets.token_urlsafe(32)


def create_access_token(
    *,
    settings: Settings,
    account_id: UUID,
    session_id: UUID,
    character_id: UUID | None = None,
) -> tuple[str, int]:
    now = utcnow()
    expires_in = settings.access_token_ttl_seconds
    payload: dict[str, Any] = {
        "sub": str(account_id),
        "sid": str(session_id),
        "iss": settings.jwt_issuer,
        "aud": settings.jwt_audience,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=expires_in)).timestamp()),
        "typ": "access",
    }
    if character_id is not None:
        payload["cid"] = str(character_id)
    token = jwt.encode(payload, settings.jwt_secret, algorithm="HS256")
    return token, expires_in


def decode_access_token(settings: Settings, token: str) -> dict[str, Any]:
    return jwt.decode(
        token,
        settings.jwt_secret,
        algorithms=["HS256"],
        audience=settings.jwt_audience,
        issuer=settings.jwt_issuer,
    )


def constant_time_compare(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))
