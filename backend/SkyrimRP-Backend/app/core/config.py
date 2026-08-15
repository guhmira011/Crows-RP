from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from urllib.parse import quote_plus

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def _read_secret_file(path: str | None) -> str | None:
    if not path:
        return None
    p = Path(path)
    if not p.is_file():
        return None
    value = p.read_text(encoding="utf-8").strip()
    return value or None


def _secret(file_env: str, value_env: str, default: str = "") -> str:
    """Prefer *_FILE (produção). Fallback para env (desenvolvimento)."""
    from_file = _read_secret_file(os.environ.get(file_env))
    if from_file:
        return from_file
    return os.environ.get(value_env, default)


def _build_database_url() -> str:
    explicit = os.environ.get("DATABASE_URL")
    password = _read_secret_file(os.environ.get("POSTGRES_PASSWORD_FILE"))
    if password:
        user = os.environ.get("POSTGRES_USER", "skyrp")
        db = os.environ.get("POSTGRES_DB", "skyrp")
        host = os.environ.get("POSTGRES_HOST", "postgres")
        port = os.environ.get("POSTGRES_PORT", "5432")
        return (
            f"postgresql+asyncpg://{quote_plus(user)}:{quote_plus(password)}"
            f"@{host}:{port}/{db}"
        )
    if explicit:
        return explicit
    return "postgresql+asyncpg://skyrp:skyrp@localhost:5432/skyrp"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    database_url: str = "postgresql+asyncpg://skyrp:skyrp@localhost:5432/skyrp"
    redis_url: str = "redis://localhost:6379/0"
    jwt_secret: str = "change-me-to-a-long-random-secret-at-least-32-chars"
    refresh_token_secret: str = "change-me-refresh-token-secret-at-least-32-chars"
    jwt_issuer: str = "skyrimrp-local"
    jwt_audience: str = "skyrimrp-launcher"
    access_token_ttl_seconds: int = 900
    refresh_token_ttl_seconds: int = 604800
    game_ticket_ttl_seconds: int = 60
    game_server_service_key: str = "change-me-game-server-service-key"
    game_server_id: str = "skyrp-local-1"
    game_server_address: str = "127.0.0.1"
    game_server_port: int = 4000
    max_characters_per_account: int = 3
    login_max_failures: int = 5
    login_lock_seconds: int = 300
    rate_limit_login_per_minute: int = 20
    rate_limit_register_per_minute: int = 10
    rate_limit_ticket_per_minute: int = 10
    cors_origins: str = "*"
    app_env: str = "local"
    soft_ban_blocks_launcher: bool = False
    permanent_ban_blocks_launcher: bool = True
    authz_cache_ttl_seconds: int = 60
    admin_elevation_ttl_seconds: int = 300
    moderator_max_punishment_hours: int = 24
    admin_max_punishment_days: int = 30
    trade_timeout_seconds: int = 300
    # PENDING (convite): timeout curto para não prender lock se o invite não abrir no client.
    trade_invite_timeout_seconds: int = 60
    party_max_members: int = 5
    party_invite_timeout_seconds: int = 30
    party_xp_require_same_cell: bool = True
    # Distância 3D do SkyMP existe (worldOrCell/pos), mas a 1ª versão usa só a mesma CELL.
    party_xp_share_range_enabled: bool = False
    admin_panel_enabled: bool = False
    admin_trace_enabled: bool = False
    economy_admin_elevation_threshold: int = 100_000
    economy_suspicious_transaction_threshold: int = 500_000

    @model_validator(mode="before")
    @classmethod
    def load_file_secrets(cls, data: object) -> object:
        if not isinstance(data, dict):
            data = {}
        data = dict(data)
        data["database_url"] = _build_database_url()
        data["jwt_secret"] = _secret("JWT_SECRET_FILE", "JWT_SECRET", data.get("jwt_secret", ""))
        data["refresh_token_secret"] = _secret(
            "REFRESH_TOKEN_SECRET_FILE",
            "REFRESH_TOKEN_SECRET",
            data.get("refresh_token_secret", ""),
        )
        data["game_server_service_key"] = _secret(
            "GAME_SERVER_SERVICE_KEY_FILE",
            "GAME_SERVER_SERVICE_KEY",
            data.get("game_server_service_key", ""),
        )
        return data


@lru_cache
def get_settings() -> Settings:
    return Settings()
