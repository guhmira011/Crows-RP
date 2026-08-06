# Admin API

Prefixo: `/api/v1/admin/`  
Todas as rotas exigem Bearer + `require_permission(...)`.

## Conta autenticada

`GET /api/v1/auth/me` → `{ account, roles[], permissions[] }` (UI only).

## Principais rotas

| Método | Path | Permissão |
|--------|------|-----------|
| GET | `/admin/users` | `users.search` ou `users.read` |
| GET | `/admin/users/{id}` | `users.read` |
| GET | `/admin/users/{id}/characters` | `characters.read` |
| GET | `/admin/users/{id}/sessions` | `sessions.read` |
| GET | `/admin/users/{id}/punishments` | `punishments.read` |
| POST | `/admin/sessions/{id}/revoke` | `sessions.revoke` |
| POST | `/admin/users/{id}/sessions/revoke-all` | `sessions.revoke` |
| POST | `/admin/users/{id}/punishments` | conforme type |
| POST | `/admin/punishments/{id}/revoke` | `punishments.revoke` |
| GET/POST/DELETE | `/admin/users/{id}/roles` | `roles.read` / `roles.assign` |
| GET | `/admin/roles`, `/admin/permissions` | `roles.read` / `permissions.read` |
| GET | `/admin/audit` | `audit.read` |
| POST | `/admin/elevation` | autenticado + senha |
| POST | `/admin/characters/{id}/disable\|restore\|reset-position` | permissões de characters |

Elevation header: `X-Admin-Elevation: <token>` nas ações críticas.
