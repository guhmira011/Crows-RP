# Permissões administrativas

Fonte de verdade no backend: `app/domain/permissions.py`.  
Espelho launcher: `SkyrimRPLauncher/Models/PermissionCodes.cs`.

## Roles → permissions (seed)

### USER
`account.self.*`, `session.self.*`, `characters.self.*`

### MODERATOR
USER + `users.search`, `users.read`, `characters.read`, `punishments.read|warn|mute|kick|suspend_short`, `reports.read|manage`

### ADMIN
MODERATOR + `users.read_sensitive`, `characters.disable|restore|position.reset`, `sessions.read|revoke`, `punishments.soft_ban|revoke`, `inventory.read`, `economy.read`, `audit.read`, `whitelist.read|manage`

### SUPERADMIN
Todas as permissions do catálogo.

## Limites de punição (duração)

| Role | TEMP_SUSPENSION / SOFT_BAN máx |
|------|--------------------------------|
| MODERATOR | 24h |
| ADMIN | 30 dias |
| SUPERADMIN | sem limite padrão |
