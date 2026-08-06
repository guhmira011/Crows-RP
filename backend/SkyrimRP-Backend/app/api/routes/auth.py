from __future__ import annotations

from fastapi import APIRouter, Depends, Request

from app.api.dependencies import (
    AuthContext,
    client_ip,
    get_authorization_service,
    get_current_auth,
    get_identity_service,
    get_rate_limit,
    get_settings_dep,
)
from app.core.config import Settings
from app.core.security_utils import hash_ip
from app.schemas import (
    LoginRequest,
    LoginResponse,
    AccountBrief,
    LogoutRequest,
    RefreshRequest,
    RegisterRequest,
    RegisterResponse,
)
from app.schemas.admin import MeAccount, MeFullResponse
from app.services.authorization import AuthorizationService
from app.services.identity import IdentityService
from app.services.rate_limit import RateLimitService

router = APIRouter(prefix="/api/v1/auth", tags=["identity"])


@router.post("/register", response_model=RegisterResponse, status_code=201)
async def register(
    body: RegisterRequest,
    request: Request,
    identity: IdentityService = Depends(get_identity_service),
    rate: RateLimitService = Depends(get_rate_limit),
    settings: Settings = Depends(get_settings_dep),
):
    ip = client_ip(request)
    await rate.check(f"register:ip:{hash_ip(ip) or 'unknown'}", settings.rate_limit_register_per_minute)
    account = await identity.register(body.username, str(body.email), body.password, hash_ip(ip))
    return RegisterResponse(id=account.id, username=account.username, status=account.status.value)


@router.post("/login", response_model=LoginResponse)
async def login(
    body: LoginRequest,
    request: Request,
    identity: IdentityService = Depends(get_identity_service),
    rate: RateLimitService = Depends(get_rate_limit),
    settings: Settings = Depends(get_settings_dep),
):
    ip = client_ip(request)
    await rate.check(f"login:ip:{hash_ip(ip) or 'unknown'}", settings.rate_limit_login_per_minute)
    access, expires_in, refresh, account, _ = await identity.login(
        body.login,
        body.password,
        ip=ip,
        user_agent=request.headers.get("user-agent"),
    )
    return LoginResponse(
        accessToken=access,
        expiresIn=expires_in,
        refreshToken=refresh,
        account=AccountBrief(id=account.id, username=account.username),
    )


@router.post("/refresh", response_model=LoginResponse)
async def refresh(
    body: RefreshRequest,
    request: Request,
    identity: IdentityService = Depends(get_identity_service),
    rate: RateLimitService = Depends(get_rate_limit),
    settings: Settings = Depends(get_settings_dep),
):
    ip = client_ip(request)
    await rate.check(f"refresh:ip:{hash_ip(ip) or 'unknown'}", settings.rate_limit_login_per_minute)
    access, expires_in, refresh_token, account = await identity.refresh(
        body.refreshToken,
        ip=ip,
        user_agent=request.headers.get("user-agent"),
    )
    return LoginResponse(
        accessToken=access,
        expiresIn=expires_in,
        refreshToken=refresh_token,
        account=AccountBrief(id=account.id, username=account.username),
    )


@router.post("/logout", status_code=204)
async def logout(
    body: LogoutRequest,
    request: Request,
    identity: IdentityService = Depends(get_identity_service),
):
    await identity.logout(body.refreshToken, client_ip(request))


@router.get("/me", response_model=MeFullResponse)
async def me(
    auth: AuthContext = Depends(get_current_auth),
    authz: AuthorizationService = Depends(get_authorization_service),
):
    roles = await authz.get_active_roles(auth.account_id)
    perms = await authz.get_effective_permissions(auth.account_id)
    return MeFullResponse(
        account=MeAccount(
            id=auth.account.id,
            username=auth.account.username,
            status=auth.account.status.value,
            createdAt=auth.account.created_at,
        ),
        roles=[r.code for r in roles],
        permissions=sorted(perms),
    )
