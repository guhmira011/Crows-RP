# Launcher — área Administração

Navegação separada da home. Menus conforme `permissions` de `/auth/me`.

| Módulo | Permissão mínima | Ações |
|--------|------------------|--------|
| Usuários | `users.read` / `users.search` | Busca, soft ban, ban permanente (+ elevation) |
| Personagens | `characters.read` | Busca global; disable / restore / reset posição |
| Sessões | `sessions.read` | Por usuário; revogar uma / todas |
| Punições | `punishments.read` | Histórico por usuário; soft ban; revogar |
| Denúncias | `reports.read` | Listar; criar / resolver / dispensar (`reports.manage`) |
| Auditoria | `audit.read` | Lista de `admin_actions` |
| Roles | `roles.read` | Catálogo + atribuir/revogar (`roles.assign`) |
| Servidores | `servers.read` | Manutenção (`servers.maintenance` + elevation) |

Esconder botão ≠ segurança. API revalida tudo.  
Logout limpa roles/permissions em memória.

Economia/Inventário: indisponível (API 501 / stub).
