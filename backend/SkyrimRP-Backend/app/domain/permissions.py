"""Fonte única de códigos de permissão e mapeamento role → permissions (seed)."""

from __future__ import annotations

from typing import Final


class PermissionCodes:
    ACCOUNT_SELF_READ = "account.self.read"
    ACCOUNT_SELF_UPDATE = "account.self.update"
    SESSION_SELF_READ = "session.self.read"
    SESSION_SELF_REVOKE = "session.self.revoke"

    USERS_SEARCH = "users.search"
    USERS_READ = "users.read"
    USERS_READ_SENSITIVE = "users.read_sensitive"
    USERS_DISABLE = "users.disable"
    USERS_BAN_PERMANENT = "users.ban_permanent"

    CHARACTERS_SELF_READ = "characters.self.read"
    CHARACTERS_SELF_CREATE = "characters.self.create"
    CHARACTERS_SELF_SELECT = "characters.self.select"
    CHARACTERS_READ = "characters.read"
    CHARACTERS_DISABLE = "characters.disable"
    CHARACTERS_RESTORE = "characters.restore"
    CHARACTERS_POSITION_RESET = "characters.position.reset"

    SESSIONS_READ = "sessions.read"
    SESSIONS_REVOKE = "sessions.revoke"
    SESSIONS_REVOKE_ALL = "sessions.revoke_all"

    PUNISHMENTS_READ = "punishments.read"
    PUNISHMENTS_WARN = "punishments.warn"
    PUNISHMENTS_MUTE = "punishments.mute"
    PUNISHMENTS_KICK = "punishments.kick"
    PUNISHMENTS_SUSPEND_SHORT = "punishments.suspend_short"
    PUNISHMENTS_SOFT_BAN = "punishments.soft_ban"
    PUNISHMENTS_PERMANENT_BAN = "punishments.permanent_ban"
    PUNISHMENTS_REVOKE = "punishments.revoke"

    REPORTS_READ = "reports.read"
    REPORTS_MANAGE = "reports.manage"

    INVENTORY_READ = "inventory.read"
    INVENTORY_ADJUST = "inventory.adjust"
    INVENTORY_VIEW = "inventory.view"
    INVENTORY_GRANT = "inventory.grant"
    INVENTORY_REMOVE = "inventory.remove"
    INVENTORY_EDIT = "inventory.edit"
    INVENTORY_TRANSFER = "inventory.transfer"
    INVENTORY_ROLLBACK = "inventory.rollback"
    INVENTORY_RECONCILE = "inventory.reconcile"
    INVENTORY_VIEW_AUDIT = "inventory.view_audit"
    INVENTORY_CANCEL_PENDING = "inventory.cancel_pending"

    ECONOMY_READ = "economy.read"
    ECONOMY_ADJUST = "economy.adjust"
    ECONOMY_CREDIT = "economy.credit"
    ECONOMY_DEBIT = "economy.debit"

    GAME_PLAYERS_READ = "game.players.read"
    GAME_PLAYER_SPECTATE = "game.player.spectate"
    GAME_PLAYER_NOCLIP = "game.player.noclip"
    GAME_PLAYER_TELEPORT_TO = "game.player.teleport_to"
    GAME_PLAYER_BRING = "game.player.bring"
    GAME_PLAYER_FREEZE = "game.player.freeze"
    GAME_PLAYER_HEAL = "game.player.heal"
    GAME_PLAYER_REVIVE = "game.player.revive"
    GAME_PLAYER_KILL = "game.player.kill"

    PROGRESSION_VIEW = "progression.view"
    PROGRESSION_HISTORY_VIEW = "progression.history.view"
    PROGRESSION_XP_GRANT = "progression.xp.grant"
    PROGRESSION_XP_REMOVE = "progression.xp.remove"
    PROGRESSION_LEVEL_SET = "progression.level.set"

    ROLES_READ = "roles.read"
    ROLES_ASSIGN = "roles.assign"
    ROLES_MANAGE = "roles.manage"

    PERMISSIONS_READ = "permissions.read"
    PERMISSIONS_MANAGE = "permissions.manage"

    AUDIT_READ = "audit.read"
    AUDIT_READ_SENSITIVE = "audit.read_sensitive"

    SERVERS_READ = "servers.read"
    SERVERS_MANAGE = "servers.manage"
    SERVERS_MAINTENANCE = "servers.maintenance"

    LAUNCHER_POLICY_READ = "launcher_policy.read"
    LAUNCHER_POLICY_MANAGE = "launcher_policy.manage"

    WHITELIST_READ = "whitelist.read"
    WHITELIST_MANAGE = "whitelist.manage"


ALL_PERMISSIONS: Final[tuple[tuple[str, str, str], ...]] = (
    (PermissionCodes.ACCOUNT_SELF_READ, "Ler própria conta", "Visualizar dados da própria conta"),
    (PermissionCodes.ACCOUNT_SELF_UPDATE, "Atualizar própria conta", "Editar dados próprios permitidos"),
    (PermissionCodes.SESSION_SELF_READ, "Ler próprias sessões", "Listar sessões do launcher"),
    (PermissionCodes.SESSION_SELF_REVOKE, "Revogar próprias sessões", "Encerrar sessões próprias"),
    (PermissionCodes.USERS_SEARCH, "Pesquisar usuários", "Busca operacional de contas"),
    (PermissionCodes.USERS_READ, "Ler usuários", "Visualizar informações básicas de contas"),
    (PermissionCodes.USERS_READ_SENSITIVE, "Ler usuários (sensível)", "Email completo e detalhes sensíveis"),
    (PermissionCodes.USERS_DISABLE, "Desabilitar usuários", "Desabilitar contas"),
    (PermissionCodes.USERS_BAN_PERMANENT, "Ban permanente (users)", "Atalho de ban permanente"),
    (PermissionCodes.CHARACTERS_SELF_READ, "Ler próprios personagens", ""),
    (PermissionCodes.CHARACTERS_SELF_CREATE, "Criar próprio personagem", ""),
    (PermissionCodes.CHARACTERS_SELF_SELECT, "Selecionar próprio personagem", ""),
    (PermissionCodes.CHARACTERS_READ, "Ler personagens", "Visualizar personagens de terceiros"),
    (PermissionCodes.CHARACTERS_DISABLE, "Desabilitar personagem", ""),
    (PermissionCodes.CHARACTERS_RESTORE, "Restaurar personagem", ""),
    (PermissionCodes.CHARACTERS_POSITION_RESET, "Resetar posição", "Corrigir posição travada"),
    (PermissionCodes.SESSIONS_READ, "Ler sessões", ""),
    (PermissionCodes.SESSIONS_REVOKE, "Revogar sessão", ""),
    (PermissionCodes.SESSIONS_REVOKE_ALL, "Revogar todas as sessões", ""),
    (PermissionCodes.PUNISHMENTS_READ, "Ler punições", ""),
    (PermissionCodes.PUNISHMENTS_WARN, "Advertir", ""),
    (PermissionCodes.PUNISHMENTS_MUTE, "Mute", ""),
    (PermissionCodes.PUNISHMENTS_KICK, "Kick", ""),
    (PermissionCodes.PUNISHMENTS_SUSPEND_SHORT, "Suspensão curta", ""),
    (PermissionCodes.PUNISHMENTS_SOFT_BAN, "Soft ban", ""),
    (PermissionCodes.PUNISHMENTS_PERMANENT_BAN, "Ban permanente", ""),
    (PermissionCodes.PUNISHMENTS_REVOKE, "Revogar punição", ""),
    (PermissionCodes.REPORTS_READ, "Ler denúncias", ""),
    (PermissionCodes.REPORTS_MANAGE, "Gerenciar denúncias", ""),
    (PermissionCodes.INVENTORY_READ, "Ler inventário", ""),
    (PermissionCodes.INVENTORY_ADJUST, "Ajustar inventário", ""),
    (PermissionCodes.INVENTORY_VIEW, "Visualizar inventário", "Consultar inventário de personagens"),
    (PermissionCodes.INVENTORY_GRANT, "Conceder itens", "Adicionar itens ao inventário"),
    (PermissionCodes.INVENTORY_REMOVE, "Remover itens", "Remover itens do inventário"),
    (PermissionCodes.INVENTORY_EDIT, "Editar instâncias", "Editar propriedades de instâncias de item"),
    (PermissionCodes.INVENTORY_TRANSFER, "Transferir itens", "Transferir itens entre personagens"),
    (PermissionCodes.INVENTORY_ROLLBACK, "Rollback de inventário", "Reverter transações de inventário"),
    (PermissionCodes.INVENTORY_RECONCILE, "Reconciliar inventário", "Reconciliar divergências com SkyMP"),
    (PermissionCodes.INVENTORY_VIEW_AUDIT, "Auditoria de inventário", "Visualizar logs de auditoria de inventário"),
    (PermissionCodes.INVENTORY_CANCEL_PENDING, "Cancelar comando pendente", "Cancelar comandos de inventário ainda não aplicados"),
    (PermissionCodes.ECONOMY_READ, "Ler economia", ""),
    (PermissionCodes.ECONOMY_ADJUST, "Ajustar economia", ""),
    (PermissionCodes.ECONOMY_CREDIT, "Creditar economia", "Criar crédito transacional"),
    (PermissionCodes.ECONOMY_DEBIT, "Debitar economia", "Criar débito transacional"),
    (PermissionCodes.GAME_PLAYERS_READ, "Listar jogadores online", "Consultar presença administrativa"),
    (PermissionCodes.GAME_PLAYER_SPECTATE, "Espectar jogador", "Iniciar e encerrar spectate administrativo"),
    (PermissionCodes.GAME_PLAYER_NOCLIP, "Noclip administrativo", "Ativar e desativar noclip autorizado"),
    (PermissionCodes.GAME_PLAYER_TELEPORT_TO, "Ir até jogador", "Teleportar staff até um jogador"),
    (PermissionCodes.GAME_PLAYER_BRING, "Puxar jogador", "Teleportar jogador até a staff"),
    (PermissionCodes.GAME_PLAYER_FREEZE, "Congelar jogador", "Freeze operacional de jogador"),
    (PermissionCodes.GAME_PLAYER_HEAL, "Curar jogador", "Restaurar vida de jogador"),
    (PermissionCodes.GAME_PLAYER_REVIVE, "Reviver jogador", "Reviver jogador"),
    (PermissionCodes.GAME_PLAYER_KILL, "Matar jogador", "Aplicar morte administrativa"),
    (PermissionCodes.PROGRESSION_VIEW, "Ver progressão", "Consultar XP/Level de personagens"),
    (PermissionCodes.PROGRESSION_HISTORY_VIEW, "Ver histórico de XP", "Consultar ledger de transações de XP"),
    (PermissionCodes.PROGRESSION_XP_GRANT, "Conceder XP", "Conceder experiência administrativamente"),
    (PermissionCodes.PROGRESSION_XP_REMOVE, "Remover XP", "Remover experiência administrativamente"),
    (PermissionCodes.PROGRESSION_LEVEL_SET, "Definir level", "Definir nível convertendo para XP mínimo"),
    (PermissionCodes.ROLES_READ, "Ler roles", ""),
    (PermissionCodes.ROLES_ASSIGN, "Atribuir roles", ""),
    (PermissionCodes.ROLES_MANAGE, "Gerenciar roles", ""),
    (PermissionCodes.PERMISSIONS_READ, "Ler permissions", ""),
    (PermissionCodes.PERMISSIONS_MANAGE, "Gerenciar permissions", ""),
    (PermissionCodes.AUDIT_READ, "Ler auditoria", ""),
    (PermissionCodes.AUDIT_READ_SENSITIVE, "Ler auditoria sensível", ""),
    (PermissionCodes.SERVERS_READ, "Ler servidores", ""),
    (PermissionCodes.SERVERS_MANAGE, "Gerenciar servidores", ""),
    (PermissionCodes.SERVERS_MAINTENANCE, "Modo manutenção", ""),
    (PermissionCodes.LAUNCHER_POLICY_READ, "Ler política launcher", ""),
    (PermissionCodes.LAUNCHER_POLICY_MANAGE, "Gerenciar política launcher", ""),
    (PermissionCodes.WHITELIST_READ, "Ler whitelist", ""),
    (PermissionCodes.WHITELIST_MANAGE, "Gerenciar whitelist", ""),
)


class RoleCodes:
    USER = "USER"
    MODERATOR = "MODERATOR"
    ADMIN = "ADMIN"
    SUPERADMIN = "SUPERADMIN"


ROLE_DEFINITIONS: Final[tuple[tuple[str, str, str, int], ...]] = (
    (RoleCodes.USER, "Usuário", "Acesso padrão do jogador", 10),
    (RoleCodes.MODERATOR, "Moderador", "Ferramentas operacionais de moderação", 20),
    (RoleCodes.ADMIN, "Administrador", "Administração do servidor", 30),
    (RoleCodes.SUPERADMIN, "Superadministrador", "Controle total do sistema", 100),
)

_USER_PERMS = (
    PermissionCodes.ACCOUNT_SELF_READ,
    PermissionCodes.ACCOUNT_SELF_UPDATE,
    PermissionCodes.SESSION_SELF_READ,
    PermissionCodes.SESSION_SELF_REVOKE,
    PermissionCodes.CHARACTERS_SELF_READ,
    PermissionCodes.CHARACTERS_SELF_CREATE,
    PermissionCodes.CHARACTERS_SELF_SELECT,
)

_MOD_EXTRA = (
    PermissionCodes.USERS_SEARCH,
    PermissionCodes.USERS_READ,
    PermissionCodes.CHARACTERS_READ,
    PermissionCodes.PUNISHMENTS_READ,
    PermissionCodes.PUNISHMENTS_WARN,
    PermissionCodes.PUNISHMENTS_MUTE,
    PermissionCodes.PUNISHMENTS_KICK,
    PermissionCodes.PUNISHMENTS_SUSPEND_SHORT,
    PermissionCodes.REPORTS_READ,
    PermissionCodes.REPORTS_MANAGE,
    PermissionCodes.GAME_PLAYERS_READ,
    PermissionCodes.GAME_PLAYER_SPECTATE,
    PermissionCodes.GAME_PLAYER_TELEPORT_TO,
    PermissionCodes.GAME_PLAYER_BRING,
)

_ADMIN_EXTRA = (
    PermissionCodes.USERS_READ_SENSITIVE,
    PermissionCodes.CHARACTERS_DISABLE,
    PermissionCodes.CHARACTERS_RESTORE,
    PermissionCodes.CHARACTERS_POSITION_RESET,
    PermissionCodes.SESSIONS_READ,
    PermissionCodes.SESSIONS_REVOKE,
    PermissionCodes.PUNISHMENTS_SOFT_BAN,
    PermissionCodes.PUNISHMENTS_REVOKE,
    PermissionCodes.INVENTORY_READ,
    PermissionCodes.INVENTORY_ADJUST,
    PermissionCodes.INVENTORY_VIEW,
    PermissionCodes.INVENTORY_GRANT,
    PermissionCodes.INVENTORY_REMOVE,
    PermissionCodes.INVENTORY_EDIT,
    PermissionCodes.INVENTORY_TRANSFER,
    PermissionCodes.INVENTORY_VIEW_AUDIT,
    PermissionCodes.INVENTORY_CANCEL_PENDING,
    PermissionCodes.ECONOMY_READ,
    PermissionCodes.ECONOMY_CREDIT,
    PermissionCodes.ECONOMY_DEBIT,
    PermissionCodes.GAME_PLAYER_NOCLIP,
    PermissionCodes.GAME_PLAYER_FREEZE,
    PermissionCodes.GAME_PLAYER_HEAL,
    PermissionCodes.GAME_PLAYER_REVIVE,
    PermissionCodes.GAME_PLAYER_KILL,
    PermissionCodes.PROGRESSION_VIEW,
    PermissionCodes.PROGRESSION_HISTORY_VIEW,
    PermissionCodes.PROGRESSION_XP_GRANT,
    PermissionCodes.PROGRESSION_XP_REMOVE,
    PermissionCodes.PROGRESSION_LEVEL_SET,
    PermissionCodes.AUDIT_READ,
    PermissionCodes.WHITELIST_READ,
    PermissionCodes.WHITELIST_MANAGE,
)

ROLE_PERMISSION_MAP: Final[dict[str, tuple[str, ...]]] = {
    RoleCodes.USER: _USER_PERMS,
    RoleCodes.MODERATOR: _USER_PERMS + _MOD_EXTRA,
    RoleCodes.ADMIN: _USER_PERMS + _MOD_EXTRA + _ADMIN_EXTRA,
    RoleCodes.SUPERADMIN: tuple(code for code, _, _ in ALL_PERMISSIONS),
}

PUNISHMENT_PERMISSION_BY_TYPE: Final[dict[str, str]] = {
    "WARNING": PermissionCodes.PUNISHMENTS_WARN,
    "MUTE": PermissionCodes.PUNISHMENTS_MUTE,
    "KICK": PermissionCodes.PUNISHMENTS_KICK,
    "TEMP_SUSPENSION": PermissionCodes.PUNISHMENTS_SUSPEND_SHORT,
    "SOFT_BAN": PermissionCodes.PUNISHMENTS_SOFT_BAN,
    "PERMANENT_BAN": PermissionCodes.PUNISHMENTS_PERMANENT_BAN,
}

GAME_BLOCKING_PUNISHMENT_TYPES: Final[frozenset[str]] = frozenset(
    {"TEMP_SUSPENSION", "SOFT_BAN", "PERMANENT_BAN"}
)
