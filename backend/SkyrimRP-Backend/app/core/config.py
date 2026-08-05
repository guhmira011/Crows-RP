from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    database_url: str = "postgresql+asyncpg://skyrp:skyrp@localhost:5432/skyrp"
    redis_url: str = "redis://localhost:6379/0"
    jwt_secret: str = "change-me-to-a-long-random-secret-at-least-32-chars"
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


@lru_cache
def get_settings() -> Settings:
    return Settings()
