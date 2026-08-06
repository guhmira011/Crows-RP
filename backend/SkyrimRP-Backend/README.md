# Skyrim RP Backend

API de autenticação, personagens e Game Tickets (especificação v2).

## Requisitos

- Docker Compose (PostgreSQL 16 + Redis 7 + backend)
- Ou Python 3.11+ local com Postgres/Redis

## Subir localmente

```bash
cd backend/SkyrimRP-Backend
cp .env.example .env
# edite JWT_SECRET e GAME_SERVER_SERVICE_KEY
docker compose up --build
```

API: `http://127.0.0.1:8080`  
Docs: `http://127.0.0.1:8080/docs`  
Health: `GET /health` · Ready: `GET /ready`

## Migrações

```bash
alembic upgrade head
alembic revision --autogenerate -m "descricao"
```

## RBAC / Admin

```bash
alembic upgrade head
python -m app.cli seed-rbac
python -m app.cli promote-superadmin --username <seu_user>
```

Documentação: `docs/RBAC_ARCHITECTURE.md`, `docs/ADMIN_API.md`, `docs/FIRST_SUPERADMIN_SETUP.md`.  
Prefixo admin: `/api/v1/admin/*` (exige permissões granulares).

## Testes

```bash
pip install -e ".[dev]"
pytest
```

## Primeira conta

```bash
curl -X POST http://127.0.0.1:8080/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{"username":"lucas","email":"lucas@example.com","password":"uma senha longa"}'
```

Documentação de arquitetura: `docs/AUTH_ARCHITECTURE_V2.md` e `docs/ROADMAP.md`.
