from __future__ import annotations

import json
import secrets
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.errors import ADMIN_ELEVATION_EXPIRED, ADMIN_ELEVATION_REQUIRED, INVALID_CREDENTIALS, AppError
from app.models import Account
from app.security.password import PasswordService
from app.services.admin_audit import AdminAuditService


class AdminElevationService:
    def __init__(
        self,
        db: AsyncSession,
        redis,
        settings: Settings,
        password: PasswordService,
        audit: AdminAuditService,
    ) -> None:
        self._db = db
        self._redis = redis
        self._settings = settings
        self._password = password
        self._audit = audit

    def _key(self, token: str) -> str:
        return f"admin_elevation:{token}"

    async def create(self, account: Account, password: str, scopes: list[str] | None = None) -> dict:
        if not self._password.verify_password(password, account.password_hash):
            raise AppError(INVALID_CREDENTIALS, "Senha inválida.", status_code=401)
        token = secrets.token_urlsafe(32)
        payload = {
            "accountId": str(account.id),
            "scopes": scopes or ["*"],
        }
        await self._redis.setex(
            self._key(token),
            self._settings.admin_elevation_ttl_seconds,
            json.dumps(payload),
        )
        await self._audit.log(
            actor_account_id=account.id,
            action_type="admin.elevation",
            result="success",
            required_permission=None,
            metadata={"scopes": payload["scopes"]},
        )
        await self._db.commit()
        return {
            "elevationToken": token,
            "expiresIn": self._settings.admin_elevation_ttl_seconds,
        }

    async def require(
        self,
        account_id: UUID,
        token: str | None,
        *,
        scope: str | None = None,
        consume: bool = False,
    ) -> None:
        if not token:
            raise AppError(ADMIN_ELEVATION_REQUIRED, "Reautenticação administrativa necessária.", status_code=403)
        raw = await self._redis.get(self._key(token))
        if not raw:
            raise AppError(ADMIN_ELEVATION_EXPIRED, "Elevation expirada ou inválida.", status_code=403)
        try:
            data = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise AppError(ADMIN_ELEVATION_EXPIRED, "Elevation inválida.", status_code=403) from exc
        if data.get("accountId") != str(account_id):
            raise AppError(ADMIN_ELEVATION_EXPIRED, "Elevation inválida.", status_code=403)
        scopes = data.get("scopes") or []
        if scope and "*" not in scopes and scope not in scopes:
            raise AppError(ADMIN_ELEVATION_REQUIRED, "Elevation sem escopo suficiente.", status_code=403)
        if consume:
            await self._redis.delete(self._key(token))
