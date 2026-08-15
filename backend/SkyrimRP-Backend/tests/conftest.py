from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator

import fakeredis.aioredis
import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import Settings, get_settings
from app.database.redis import get_redis
from app.database.session import Base, get_db
from app.main import create_app
from app.security.password import PasswordService


@pytest.fixture(scope="session")
def event_loop():
    loop = asyncio.new_event_loop()
    yield loop
    loop.close()


@pytest_asyncio.fixture
async def redis_client():
    client = fakeredis.aioredis.FakeRedis(decode_responses=True)
    yield client
    await client.flushall()
    await client.aclose()


@pytest_asyncio.fixture
async def engine_and_sessionmaker():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", future=True)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    Session = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    from app.db.seed_rbac import seed_rbac

    async with Session() as session:
        await seed_rbac(session, assign_default_user=False)
    yield engine, Session
    await engine.dispose()


@pytest_asyncio.fixture
async def db_session(engine_and_sessionmaker) -> AsyncIterator[AsyncSession]:
    _engine, Session = engine_and_sessionmaker
    async with Session() as session:
        yield session


@pytest_asyncio.fixture
async def client(engine_and_sessionmaker, redis_client) -> AsyncIterator[AsyncClient]:
    _engine, Session = engine_and_sessionmaker
    get_settings.cache_clear()

    # Settings imutável: sobrescreve via env / novo cache com monkeypatch de get_settings
    test_settings = Settings(
        database_url="sqlite+aiosqlite:///:memory:",
        redis_url="redis://localhost:6379/0",
        jwt_secret="test-secret-key-at-least-32-characters-long",
        game_server_service_key="test-service-key",
        game_server_id="skyrp-local-1",
        login_max_failures=3,
        login_lock_seconds=60,
        rate_limit_login_per_minute=1000,
        rate_limit_register_per_minute=1000,
        rate_limit_ticket_per_minute=1000,
        admin_panel_enabled=True,
    )

    def _settings() -> Settings:
        return test_settings

    get_settings.cache_clear()
    import app.core.config as config_mod
    import app.api.dependencies as deps_mod

    original = config_mod.get_settings
    config_mod.get_settings = _settings  # type: ignore
    deps_mod.get_settings = _settings  # type: ignore

    app = create_app()

    async def _db():
        async with Session() as session:
            yield session

    async def _redis():
        return redis_client

    app.dependency_overrides[get_db] = _db
    app.dependency_overrides[get_redis] = _redis

    # force settings dep
    from app.api.dependencies import get_settings_dep

    async def _settings_dep():
        return test_settings

    app.dependency_overrides[get_settings_dep] = _settings_dep

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac

    app.dependency_overrides.clear()
    config_mod.get_settings = original  # type: ignore
    get_settings.cache_clear()


@pytest.fixture
def password_service() -> PasswordService:
    return PasswordService()
