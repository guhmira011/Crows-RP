from __future__ import annotations

from dataclasses import dataclass
from uuid import UUID

from fastapi import Depends, Header, Request
from jwt import ExpiredSignatureError, InvalidTokenError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from collections.abc import Callable, Coroutine
from typing import Any

from app.core.errors import PERMISSION_DENIED, SERVER_NOT_AUTHORIZED, TOKEN_EXPIRED, TOKEN_REVOKED, AppError
from app.core.security_utils import constant_time_compare, decode_access_token
from app.database.redis import get_redis
from app.database.session import get_db
from app.models import Account, RefreshSession, RefreshSessionStatus
from app.security.password import PasswordService
from app.services.admin_audit import AdminAuditService
from app.services.admin_elevation import AdminElevationService
from app.services.audit import AuditService
from app.services.authorization import AuthorizationService
from app.services.character import CharacterService
from app.services.game_administration import GameAdministrationService
from app.services.game_ticket import GameTicketService
from app.services.identity import IdentityService
from app.services.inventory.catalog import ItemCatalogService
from app.services.inventory.query import InventoryQueryService
from app.services.inventory.transactions import InventoryTransactionService
from app.services.inventory.audit import InventoryAuditService
from app.services.inventory.reconciliation import InventoryReconciliationService
from app.services.punishment import PunishmentService
from app.services.rate_limit import RateLimitService
from app.services.role_service import RoleService
from app.adapters.inventory.skymp import SkyMpInventoryAdapter
from app.adapters.inventory.protocol import GameInventoryAdapter
from app.services.inventory.lock import InventoryDistributedLock
from app.services.trade import TradeService
from app.services.inventory.sync import InventorySyncService
from app.services.progression.cache import ProgressionCache
from app.services.progression.experience_service import ExperienceService
from app.services.progression.lock import ProgressionDistributedLock
from app.services.progression.progression_service import ProgressionService
from app.services.progression.allocation_service import AllocationService
from app.services.combat.combat_service import CombatService
from app.services.party import PartyService


@dataclass
class AuthContext:
    account: Account
    session: RefreshSession
    account_id: UUID
    session_id: UUID
    character_id: UUID | None


from app.services.admin_authorization import AdminAuthorizationService
from app.services.admin_realtime import AdminRealtimePublisher
from app.services.economy import EconomyService
from app.services.admin_logs import AdminLogsService
from app.services.admin_moderation import AdminModerationService
from app.services.admin_inventory import AdminInventoryService


async def get_settings_dep() -> Settings:
    return get_settings()


async def get_password_service() -> PasswordService:
    return PasswordService()


async def get_audit_service(db: AsyncSession = Depends(get_db)) -> AuditService:
    return AuditService(db)


async def get_identity_service(
    db: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings_dep),
    password: PasswordService = Depends(get_password_service),
    audit: AuditService = Depends(get_audit_service),
) -> IdentityService:
    return IdentityService(db, settings, password, audit)


async def get_character_service(
    db: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings_dep),
    audit: AuditService = Depends(get_audit_service),
) -> CharacterService:
    return CharacterService(db, settings, audit)


async def get_game_ticket_service(
    db: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings_dep),
    audit: AuditService = Depends(get_audit_service),
    redis=Depends(get_redis),
) -> GameTicketService:
    return GameTicketService(db, redis, settings, audit)


async def get_rate_limit(
    settings: Settings = Depends(get_settings_dep),
    redis=Depends(get_redis),
) -> RateLimitService:
    return RateLimitService(redis, settings)


def client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    if request.client:
        return request.client.host
    return None


async def get_current_auth(
    request: Request,
    db: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings_dep),
    authorization: str | None = Header(default=None),
) -> AuthContext:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise AppError(TOKEN_REVOKED, "Token ausente ou inválido.", status_code=401)
    token = authorization.split(" ", 1)[1].strip()
    try:
        payload = decode_access_token(settings, token)
    except ExpiredSignatureError as exc:
        raise AppError(TOKEN_EXPIRED, "Access token expirado.", status_code=401) from exc
    except InvalidTokenError as exc:
        raise AppError(TOKEN_REVOKED, "Access token inválido.", status_code=401) from exc

    account_id = UUID(payload["sub"])
    session_id = UUID(payload["sid"])
    account = await db.get(Account, account_id)
    session = await db.get(RefreshSession, session_id)
    if account is None or session is None or session.status != RefreshSessionStatus.active:
        raise AppError(TOKEN_REVOKED, "Sessão inválida.", status_code=401)
    if session.account_id != account_id:
        raise AppError(TOKEN_REVOKED, "Sessão inválida.", status_code=401)

    # Sessão é a fonte de verdade após /characters/{id}/select.
    # O claim JWT "cid" pode estar stale até o próximo refresh.
    cid = payload.get("cid")
    character_id = session.selected_character_id or (UUID(cid) if cid else None)
    return AuthContext(
        account=account,
        session=session,
        account_id=account_id,
        session_id=session_id,
        character_id=character_id,
    )


async def require_service_key(
    settings: Settings = Depends(get_settings_dep),
    x_service_key: str | None = Header(default=None, alias="X-Service-Key"),
) -> None:
    expected = settings.game_server_service_key
    if not x_service_key or not constant_time_compare(x_service_key, expected):
        raise AppError(SERVER_NOT_AUTHORIZED, "Serviço não autorizado.", status_code=401)


async def get_admin_audit_service(db: AsyncSession = Depends(get_db)) -> AdminAuditService:
    return AdminAuditService(db)


async def get_admin_realtime_publisher(redis=Depends(get_redis)) -> AdminRealtimePublisher:
    return AdminRealtimePublisher(redis)


async def get_authorization_service(
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
    settings: Settings = Depends(get_settings_dep),
) -> AuthorizationService:
    return AuthorizationService(db, redis, settings)


async def get_admin_authorization_service(
    db: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings_dep),
    authz: AuthorizationService = Depends(get_authorization_service),
    audit: AdminAuditService = Depends(get_admin_audit_service),
    realtime: AdminRealtimePublisher = Depends(get_admin_realtime_publisher),
) -> AdminAuthorizationService:
    return AdminAuthorizationService(db, settings, authz, audit, realtime)


async def get_role_service(
    db: AsyncSession = Depends(get_db),
    authz: AuthorizationService = Depends(get_authorization_service),
    audit: AdminAuditService = Depends(get_admin_audit_service),
) -> RoleService:
    return RoleService(db, authz, audit)


async def get_game_administration_service(
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
) -> GameAdministrationService:
    return GameAdministrationService(db, redis)


async def get_admin_elevation_service(
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
    settings: Settings = Depends(get_settings_dep),
    password: PasswordService = Depends(get_password_service),
    audit: AdminAuditService = Depends(get_admin_audit_service),
) -> AdminElevationService:
    return AdminElevationService(db, redis, settings, password, audit)


async def get_punishment_service(
    db: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings_dep),
    authz: AuthorizationService = Depends(get_authorization_service),
    audit: AdminAuditService = Depends(get_admin_audit_service),
    game_admin: GameAdministrationService = Depends(get_game_administration_service),
    elevation: AdminElevationService = Depends(get_admin_elevation_service),
) -> PunishmentService:
    return PunishmentService(db, settings, authz, audit, game_admin, elevation)


async def get_economy_service(
    db: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings_dep),
    authorization: AdminAuthorizationService = Depends(get_admin_authorization_service),
    elevation: AdminElevationService = Depends(get_admin_elevation_service),
    audit: AdminAuditService = Depends(get_admin_audit_service),
    realtime: AdminRealtimePublisher = Depends(get_admin_realtime_publisher),
) -> EconomyService:
    return EconomyService(db, settings, authorization, elevation, audit, realtime)


async def get_admin_logs_service(
    db: AsyncSession = Depends(get_db),
    authorization: AdminAuthorizationService = Depends(get_admin_authorization_service),
) -> AdminLogsService:
    return AdminLogsService(db, authorization)


async def get_admin_moderation_service(
    db: AsyncSession = Depends(get_db),
    authorization: AdminAuthorizationService = Depends(get_admin_authorization_service),
    punishments: PunishmentService = Depends(get_punishment_service),
    elevation: AdminElevationService = Depends(get_admin_elevation_service),
) -> AdminModerationService:
    return AdminModerationService(db, authorization, punishments, elevation)


_inventory_adapter_override: GameInventoryAdapter | None = None


def set_inventory_adapter_override(adapter: GameInventoryAdapter | None) -> None:
    """Usado em testes para injetar FakeGameInventoryAdapter."""
    global _inventory_adapter_override
    _inventory_adapter_override = adapter


async def get_game_inventory_adapter(redis=Depends(get_redis)) -> GameInventoryAdapter:
    if _inventory_adapter_override is not None:
        return _inventory_adapter_override
    return SkyMpInventoryAdapter(redis)


async def get_item_catalog_service(db: AsyncSession = Depends(get_db)) -> ItemCatalogService:
    return ItemCatalogService(db)


async def get_inventory_query_service(
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
    adapter: GameInventoryAdapter = Depends(get_game_inventory_adapter),
    catalog: ItemCatalogService = Depends(get_item_catalog_service),
) -> InventoryQueryService:
    return InventoryQueryService(db, redis, adapter, catalog)


async def get_inventory_transaction_service(
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
    adapter: GameInventoryAdapter = Depends(get_game_inventory_adapter),
    catalog: ItemCatalogService = Depends(get_item_catalog_service),
) -> InventoryTransactionService:
    return InventoryTransactionService(
        db,
        redis,
        adapter,
        catalog=catalog,
        audit=InventoryAuditService(db),
        lock=InventoryDistributedLock(redis),
    )


async def get_admin_inventory_service(
    db: AsyncSession = Depends(get_db),
    authorization: AdminAuthorizationService = Depends(get_admin_authorization_service),
    query: InventoryQueryService = Depends(get_inventory_query_service),
    transactions: InventoryTransactionService = Depends(get_inventory_transaction_service),
    catalog: ItemCatalogService = Depends(get_item_catalog_service),
    realtime: AdminRealtimePublisher = Depends(get_admin_realtime_publisher),
) -> AdminInventoryService:
    return AdminInventoryService(db, authorization, query, transactions, catalog, realtime)


async def get_inventory_sync_service(
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
    adapter: GameInventoryAdapter = Depends(get_game_inventory_adapter),
) -> InventorySyncService:
    return InventorySyncService(db, redis, adapter)


async def get_trade_service(
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
    transactions: InventoryTransactionService = Depends(get_inventory_transaction_service),
    catalog: ItemCatalogService = Depends(get_item_catalog_service),
    settings: Settings = Depends(get_settings_dep),
    sync: InventorySyncService = Depends(get_inventory_sync_service),
) -> TradeService:
    return TradeService(
        db,
        redis,
        transactions,
        catalog=catalog,
        lock=InventoryDistributedLock(redis),
        settings=settings,
        sync=sync,
    )


async def get_inventory_reconciliation_service(
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
    adapter: GameInventoryAdapter = Depends(get_game_inventory_adapter),
    catalog: ItemCatalogService = Depends(get_item_catalog_service),
) -> InventoryReconciliationService:
    return InventoryReconciliationService(db, redis, adapter, catalog=catalog)


async def get_experience_service(
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
    audit: AuditService = Depends(get_audit_service),
) -> ExperienceService:
    cache = ProgressionCache(redis)
    return ExperienceService(
        db,
        redis,
        audit=audit,
        lock=ProgressionDistributedLock(redis),
        cache=cache,
    )


async def get_allocation_service(
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
    experience: ExperienceService = Depends(get_experience_service),
    audit: AuditService = Depends(get_audit_service),
) -> AllocationService:
    cache = ProgressionCache(redis)
    return AllocationService(
        db,
        redis,
        experience=experience,
        audit=audit,
        lock=ProgressionDistributedLock(redis),
        cache=cache,
    )


async def get_progression_service(
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
    experience: ExperienceService = Depends(get_experience_service),
    allocation: AllocationService = Depends(get_allocation_service),
) -> ProgressionService:
    return ProgressionService(
        db,
        redis,
        experience=experience,
        allocation=allocation,
        cache=ProgressionCache(redis),
    )


async def get_party_service(
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
    settings: Settings = Depends(get_settings_dep),
    audit: AuditService = Depends(get_audit_service),
) -> PartyService:
    return PartyService(db, redis, settings=settings, audit=audit)


async def get_combat_service(
    db: AsyncSession = Depends(get_db),
    redis=Depends(get_redis),
    experience: ExperienceService = Depends(get_experience_service),
    audit: AuditService = Depends(get_audit_service),
    party: PartyService = Depends(get_party_service),
) -> CombatService:
    return CombatService(db, redis, experience=experience, audit=audit, party=party)


def require_permission(*permission_codes: str) -> Callable[..., Coroutine[Any, Any, AuthContext]]:
    async def _dep(
        auth: AuthContext = Depends(get_current_auth),
        authz: AuthorizationService = Depends(get_authorization_service),
    ) -> AuthContext:
        perms = await authz.get_effective_permissions(auth.account_id)
        if not any(code in perms for code in permission_codes):
            raise AppError(PERMISSION_DENIED, "Permissão insuficiente.", status_code=403)
        return auth

    return _dep


async def get_admin_user_queries() -> None:
    return None
