from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.api.routes import adapter, admin, admin_inventory, admin_progression, auth, characters, game, internal_admin, party, progression, trade
from app.core.config import get_settings
from app.core.errors import AppError, VALIDATION_ERROR
from app.database.redis import close_redis, get_redis
from app.database.session import engine


@asynccontextmanager
async def lifespan(_app: FastAPI):
    from app.services.inventory.catalog_startup import validate_item_catalog_on_startup

    validate_item_catalog_on_startup(strict=False)
    yield
    await close_redis()
    await engine.dispose()


def _format_validation_message(errors: list[dict]) -> str:
    parts: list[str] = []
    for err in errors:
        loc = [str(x) for x in err.get("loc", []) if x != "body"]
        field = loc[-1] if loc else "campo"
        msg = str(err.get("msg", "inválido"))
        if field == "password" and "at least" in msg.lower():
            parts.append("Senha deve ter no mínimo 10 caracteres.")
        elif field == "password" and "at most" in msg.lower():
            parts.append("Senha deve ter no máximo 128 caracteres.")
        elif field == "username" and "at least" in msg.lower():
            parts.append("Username deve ter no mínimo 3 caracteres.")
        elif field == "email":
            parts.append("Informe um email válido.")
        else:
            parts.append(f"{field}: {msg}")
    return " ".join(parts) if parts else "Dados inválidos."


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="Skyrim RP Backend", version="0.1.0", lifespan=lifespan)

    origins = [o.strip() for o in settings.cors_origins.split(",") if o.strip()]
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins if origins != ["*"] else ["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(AppError)
    async def app_error_handler(_request: Request, exc: AppError):
        payload: dict = {"code": exc.code, "message": exc.message}
        if exc.metadata:
            payload["metadata"] = exc.metadata
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": payload},
        )

    @app.exception_handler(RequestValidationError)
    async def validation_error_handler(_request: Request, exc: RequestValidationError):
        return JSONResponse(
            status_code=422,
            content={
                "error": {
                    "code": VALIDATION_ERROR,
                    "message": _format_validation_message(exc.errors()),
                }
            },
        )

    @app.get("/health")
    async def health():
        return {"status": "ok"}

    @app.get("/ready")
    async def ready():
        try:
            async with engine.connect() as conn:
                await conn.execute(text("SELECT 1"))
            redis = await get_redis()
            await redis.ping()
        except Exception:
            return JSONResponse(status_code=503, content={"status": "not_ready"})
        return {"status": "ready"}

    app.include_router(auth.router)
    app.include_router(characters.router)
    app.include_router(progression.router)
    app.include_router(trade.router)
    app.include_router(party.router)
    app.include_router(game.router)
    app.include_router(admin_inventory.router)  # antes de admin: /characters/search
    app.include_router(admin_progression.router)
    app.include_router(admin.router)
    app.include_router(adapter.router)
    app.include_router(internal_admin.router)
    return app


app = create_app()
