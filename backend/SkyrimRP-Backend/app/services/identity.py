from __future__ import annotations

import re
from datetime import timedelta
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.errors import (
    ACCOUNT_BANNED,
    ACCOUNT_DISABLED,
    ACCOUNT_LOCKED,
    CONFLICT,
    INVALID_CREDENTIALS,
    TOKEN_EXPIRED,
    TOKEN_REVOKED,
    VALIDATION_ERROR,
    AppError,
)
from app.core.ids import new_uuid7
from app.core.security_utils import (
    create_access_token,
    ensure_utc,
    generate_refresh_token,
    hash_ip,
    hash_user_agent,
    sha256_hex,
    utcnow,
)
from app.models import Account, AccountStatus, RefreshSession, RefreshSessionStatus
from app.security.password import PasswordService
from app.services.audit import AuditService


_USERNAME_RE = re.compile(r"^[a-z0-9_]{3,64}$")


def normalize_username(value: str) -> str:
    return value.strip().lower()


def normalize_email(value: str) -> str:
    return value.strip().lower()


class IdentityService:
    def __init__(
        self,
        db: AsyncSession,
        settings: Settings,
        password: PasswordService,
        audit: AuditService,
    ) -> None:
        self._db = db
        self._settings = settings
        self._password = password
        self._audit = audit

    async def register(self, username: str, email: str, password: str, ip_hash: str | None) -> Account:
        username_n = normalize_username(username)
        email_n = normalize_email(email)
        if not _USERNAME_RE.match(username_n):
            raise AppError(VALIDATION_ERROR, "Username inválido.", status_code=422)
        if len(password) < 8 or len(password) > 128:
            raise AppError(VALIDATION_ERROR, "Senha deve ter entre 8 e 128 caracteres.", status_code=422)

        existing = await self._db.scalar(
            select(Account).where(or_(Account.username == username_n, Account.email == email_n))
        )
        if existing:
            raise AppError(CONFLICT, "Username ou email já em uso.", status_code=409)

        account = Account(
            id=new_uuid7(),
            username=username_n,
            email=email_n,
            password_hash=self._password.hash_password(password),
            status=AccountStatus.active,
            created_at=utcnow(),
            updated_at=utcnow(),
            failed_login_attempts=0,
        )
        self._db.add(account)
        await self._db.flush()
        # Role USER se seed já rodou (idempotente se role ausente).
        from app.domain.permissions import RoleCodes
        from app.models import AccountRole, Role

        user_role = await self._db.scalar(select(Role).where(Role.code == RoleCodes.USER))
        if user_role:
            self._db.add(
                AccountRole(
                    id=new_uuid7(),
                    account_id=account.id,
                    role_id=user_role.id,
                    assigned_by_account_id=None,
                    reason="register default USER",
                    created_at=utcnow(),
                )
            )
        await self._audit.log(
            event_type="account_registered",
            result="success",
            account_id=account.id,
            ip_hash=ip_hash,
        )
        await self._db.commit()
        await self._db.refresh(account)
        return account

    def _assert_account_usable(self, account: Account) -> None:
        now = utcnow()
        if account.locked_until and ensure_utc(account.locked_until) > now:
            raise AppError(ACCOUNT_LOCKED, "Conta temporariamente bloqueada.", status_code=403)
        if account.status == AccountStatus.disabled:
            raise AppError(ACCOUNT_DISABLED, "Conta desabilitada.", status_code=403)
        if account.status == AccountStatus.banned:
            raise AppError(ACCOUNT_BANNED, "Conta banida.", status_code=403)

    async def login(
        self,
        login: str,
        password: str,
        *,
        ip: str | None,
        user_agent: str | None,
    ) -> tuple[str, int, str, Account, RefreshSession]:
        login_n = login.strip().lower()
        account = await self._db.scalar(
            select(Account).where(or_(Account.username == login_n, Account.email == login_n))
        )
        ip_h = hash_ip(ip)
        if account is None:
            await self._audit.log(event_type="login_failed", result="failure", ip_hash=ip_h)
            await self._db.commit()
            raise AppError(INVALID_CREDENTIALS, "Usuário ou senha inválidos.", status_code=401)

        try:
            self._assert_account_usable(account)
        except AppError:
            await self._audit.log(
                event_type="login_failed",
                result="failure",
                account_id=account.id,
                ip_hash=ip_h,
                metadata={"reason": account.status.value},
            )
            await self._db.commit()
            raise

        if not self._password.verify_password(password, account.password_hash):
            account.failed_login_attempts += 1
            if account.failed_login_attempts >= self._settings.login_max_failures:
                account.locked_until = utcnow() + timedelta(seconds=self._settings.login_lock_seconds)
                await self._audit.log(
                    event_type="account_locked",
                    result="failure",
                    account_id=account.id,
                    ip_hash=ip_h,
                )
            await self._audit.log(
                event_type="login_failed",
                result="failure",
                account_id=account.id,
                ip_hash=ip_h,
            )
            await self._db.commit()
            raise AppError(INVALID_CREDENTIALS, "Usuário ou senha inválidos.", status_code=401)

        if self._password.needs_rehash(account.password_hash):
            account.password_hash = self._password.hash_password(password)

        account.failed_login_attempts = 0
        account.locked_until = None
        account.last_login_at = utcnow()
        account.updated_at = utcnow()

        access, refresh, session = await self._issue_session(account, ip=ip, user_agent=user_agent)
        await self._audit.log(
            event_type="login_success",
            result="success",
            account_id=account.id,
            session_id=session.id,
            ip_hash=ip_h,
        )
        await self._db.commit()
        return access, self._settings.access_token_ttl_seconds, refresh, account, session

    async def _issue_session(
        self,
        account: Account,
        *,
        ip: str | None,
        user_agent: str | None,
        character_id: UUID | None = None,
        existing_session: RefreshSession | None = None,
    ) -> tuple[str, str, RefreshSession]:
        now = utcnow()
        refresh_plain = generate_refresh_token()
        refresh_hash = sha256_hex(refresh_plain)
        session = existing_session or RefreshSession(id=new_uuid7(), account_id=account.id)
        if existing_session is None:
            self._db.add(session)

        session.refresh_token_hash = refresh_hash
        session.status = RefreshSessionStatus.active
        if existing_session is None:
            session.created_at = now
        session.expires_at = now + timedelta(seconds=self._settings.access_token_ttl_seconds)
        session.refresh_expires_at = now + timedelta(seconds=self._settings.refresh_token_ttl_seconds)
        session.revoked_at = None
        session.last_seen_at = now
        session.ip_hash = hash_ip(ip)
        session.user_agent_hash = hash_user_agent(user_agent)
        if character_id is not None:
            session.selected_character_id = character_id

        access, _ = create_access_token(
            settings=self._settings,
            account_id=account.id,
            session_id=session.id,
            character_id=session.selected_character_id,
        )
        session.token_hash = sha256_hex(access)
        session.expires_at = now + timedelta(seconds=self._settings.access_token_ttl_seconds)
        await self._db.flush()
        return access, refresh_plain, session

    async def refresh(
        self,
        refresh_token: str,
        *,
        ip: str | None,
        user_agent: str | None,
    ) -> tuple[str, int, str, Account]:
        token_hash = sha256_hex(refresh_token)
        session = await self._db.scalar(
            select(RefreshSession).where(RefreshSession.refresh_token_hash == token_hash)
        )
        ip_h = hash_ip(ip)

        if session is None:
            # possível reuse: procurar se algum hash antigo bate — sem histórico, só falha
            raise AppError(TOKEN_REVOKED, "Refresh token inválido ou revogado.", status_code=401)

        if session.status != RefreshSessionStatus.active:
            # reuso de token revogado → revoga sessão (já revogada) e falha
            session.status = RefreshSessionStatus.revoked
            session.revoked_at = utcnow()
            await self._audit.log(
                event_type="refresh_reuse_detected",
                result="failure",
                account_id=session.account_id,
                session_id=session.id,
                ip_hash=ip_h,
            )
            await self._db.commit()
            raise AppError(TOKEN_REVOKED, "Refresh token inválido ou revogado.", status_code=401)

        if ensure_utc(session.refresh_expires_at) < utcnow():
            session.status = RefreshSessionStatus.expired
            await self._db.commit()
            raise AppError(TOKEN_EXPIRED, "Refresh token expirado.", status_code=401)

        account = await self._db.get(Account, session.account_id)
        if account is None:
            raise AppError(TOKEN_REVOKED, "Refresh token inválido ou revogado.", status_code=401)
        self._assert_account_usable(account)

        # rotação: marca hash antigo como revogado trocando o hash
        old_hash = session.refresh_token_hash
        access, refresh, session = await self._issue_session(
            account,
            ip=ip,
            user_agent=user_agent,
            character_id=session.selected_character_id,
            existing_session=session,
        )
        await self._audit.log(
            event_type="refresh_rotated",
            result="success",
            account_id=account.id,
            session_id=session.id,
            ip_hash=ip_h,
            metadata={"prev_hash_prefix": old_hash[:8]},
        )
        await self._db.commit()
        return access, self._settings.access_token_ttl_seconds, refresh, account

    async def logout(self, refresh_token: str, ip: str | None) -> None:
        token_hash = sha256_hex(refresh_token)
        session = await self._db.scalar(
            select(RefreshSession).where(RefreshSession.refresh_token_hash == token_hash)
        )
        if session and session.status == RefreshSessionStatus.active:
            session.status = RefreshSessionStatus.revoked
            session.revoked_at = utcnow()
            await self._audit.log(
                event_type="logout",
                result="success",
                account_id=session.account_id,
                session_id=session.id,
                ip_hash=hash_ip(ip),
            )
            await self._db.commit()

    async def get_account(self, account_id: UUID) -> Account:
        account = await self._db.get(Account, account_id)
        if account is None:
            raise AppError(INVALID_CREDENTIALS, "Conta não encontrada.", status_code=401)
        return account
