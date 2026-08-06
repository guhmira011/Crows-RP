# Arquitetura RBAC — Crows RP

## Princípio

Autorização exclusiva na API. O launcher só usa `roles`/`permissions` de `GET /api/v1/auth/me` para UI. JWT não carrega permissões.

## Modelo

```text
accounts ──< account_roles >── roles ──< role_permissions >── permissions
```

- Um account pode ter várias roles ativas (`revoked_at IS NULL`, `expires_at` futuro ou nulo).
- Permissões efetivas = união das permissions das roles ativas.
- Cache Redis: `authz:account:{id}:permissions` (TTL curto; invalidar em assign/revoke/role_permissions).

## Hierarquia

`priority`: USER=10, MODERATOR=20, ADMIN=30, SUPERADMIN=100.

Regra: `actor.max_priority > target.max_priority` para ações sobre o alvo.  
Último SUPERADMIN ativo não pode ser revogado.  
Sem `roles.manage_superadmin` nesta versão.

## Componentes

| Componente | Papel |
|------------|--------|
| `PermissionCodes` | Fonte única de codes |
| `AuthorizationService` | has/get/can_manage + cache |
| `require_permission` | Dependency FastAPI |
| `PunishmentService` | Soft ban / bans derivados |
| `AdminElevationService` | Token Redis 5 min |
| `GameAdministrationService` | Kick / revoke tickets |

Ver também: [ADMIN_PERMISSIONS.md](ADMIN_PERMISSIONS.md), [ADMIN_API.md](ADMIN_API.md), [PUNISHMENT_SYSTEM.md](PUNISHMENT_SYSTEM.md).
