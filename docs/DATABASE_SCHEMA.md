# Schema de Banco — Especificação v2

> Documento canônico (não existia versão v1 em arquivo). Alinhado a
> [AUTH_ARCHITECTURE_V2.md](AUTH_ARCHITECTURE_V2.md). Schema **lógico** — DDL e
> particionamento físico serão definidos na implementação (Alembic).

## Diretrizes

- PostgreSQL = estado permanente. Proibido: posição em tempo real, heartbeat,
  presença, sessões online (Redis — ver [REDIS_USAGE.md](REDIS_USAGE.md)).
- IDs: **UUIDv7** (ordenação temporal amiga de B-tree). Fallback: geração em aplicação
  (`uuid6`/`uuid_utils`); em último caso UUIDv4 com nota de migração aqui.
- Segredos: senha só como Argon2id; tokens/tickets só como SHA-256; IP/user-agent só
  como hash.
- Migrations por Alembic; `create_all()` apenas em testes isolados.
- Separação de domínio: tabelas de Identity e de Game não são unidas em regras de
  negócio; a fronteira é `account_id`.

## Identity Domain

### accounts

```text
id                     UUIDv7 PK
username               citext/único (normalizado)
email                  citext/único (normalizado)
password_hash          text (Argon2id) — nunca exposto
status                 enum: active | disabled | banned | pending
created_at             timestamptz
updated_at             timestamptz
last_login_at          timestamptz null
failed_login_attempts  int default 0
locked_until           timestamptz null
-- Planejados (não nesta entrega RBAC):
email_verified         bool
two_factor_enabled     bool
created_by             UUID null
updated_by             UUID null
-- Roles/bans: ver tabelas RBAC abaixo (não colunas role/ban_* em accounts)
```

### RBAC / Admin (migration `0002_rbac_admin`)

```text
roles                  id, code, name, priority, description, ...
permissions            id, code, name, description, ...
role_permissions       role_id, permission_id
account_roles          id, account_id, role_id, assigned_by, revoked_at, ...
punishments            id, account_id, type, status, reason, expires_at, ...
admin_actions          id, actor_account_id, target_*, action_type, ...
reports                id, reporter_account_id, target_account_id, status, reason, ...
server_policies        key PK, value_json, updated_by_account_id, updated_at
```

Estado de ban **derivado** de `punishments` ativas (não só `accounts.status`).
Detalhes: [RBAC_ARCHITECTURE.md](RBAC_ARCHITECTURE.md), [PUNISHMENT_SYSTEM.md](PUNISHMENT_SYSTEM.md).

### refresh_sessions

```text
id                   UUIDv7 PK
account_id           FK accounts
token_hash           text null (access corrente, para revogação)
refresh_token_hash   text (SHA-256) — nunca texto puro
status               enum: active | revoked | expired
created_at           timestamptz
expires_at           timestamptz
refresh_expires_at   timestamptz
revoked_at           timestamptz null
last_seen_at         timestamptz null
ip_hash              text null
user_agent_hash      text null
```

Game Sessions **não** têm tabela: vivem no Redis
([PLAYER_REGISTRY.md](PLAYER_REGISTRY.md)); sua trilha durável é o `audit_logs`.

## Game Domain

Modelo lógico dividido (ver [GAME_DOMAIN.md](GAME_DOMAIN.md)). A implementação pode
começar com `characters` única + colunas agrupadas e extrair tabelas satélites quando
houver pressão real — a arquitetura lógica é o contrato.

### characters (identidade)

```text
id             UUIDv7 PK
account_id     FK accounts
slot_number    int (1..3) — único por conta (account_id, slot_number)
name           text único conforme regra configurável
status         enum: active | dead | archived | banned
created_at     timestamptz
updated_at     timestamptz
last_played_at timestamptz null
```

### character_appearance

```text
character_id     FK/PK characters
race             text
sex              int
appearance_data  jsonb — somente conteúdo validado pelo servidor
```

### character_position (última posição persistida)

```text
character_id       FK/PK characters
last_world_or_cell bigint
last_position_x/y/z double precision
last_angle_x/y/z    double precision
saved_at            timestamptz
```

### character_state / character_stats

```text
character_state: flags duráveis (vivo/morto, condições, quests RP)
character_stats: nível, experiência, skills — sempre escritos pelo servidor
```

### character_inventory (futuro — Fase 6)

Reservado; sem decisão de schema nesta etapa.

## Integração (Adapter)

### engine_profiles (mapeamento profileId ↔ characterId)

Única tabela onde `profileId` existe; lida/escrita apenas pela Internal API consumida
pelo [SkyMP Adapter](SKYMP_ADAPTER.md):

```text
profile_id     bigint PK (sequence — alocado pelo backend, nunca pelo cliente)
character_id   FK characters, único
server_id      text (engine/servidor a que pertence)
created_at     timestamptz
```

### game_tickets (registro permanente)

Ticket **ativo** vive no Redis; esta tabela é a trilha durável:

```text
id            UUIDv7 PK
account_id    FK accounts
character_id  FK characters
ticket_hash   text (SHA-256) — nunca o valor puro; nunca UUID como segredo
status        enum: pending | consumed | expired | invalidated
created_at    timestamptz
expires_at    timestamptz
consumed_at   timestamptz null
server_id     text
```

Consumo atômico obrigatório (Redis `GETDEL` ou
`UPDATE ... WHERE status='pending' AND expires_at > now() RETURNING`).

## Transversal

### audit_logs

```text
id            UUIDv7 PK
account_id    UUID null
character_id  UUID null
session_id    UUID null
event_type    text (account_registered, login_success, login_failed, logout,
              character_created, character_selected, ticket_issued,
              ticket_consumed, ticket_invalid, session_revoked, ...)
result        text
ip_hash       text null
metadata_json jsonb — sem senha, token ou ticket completos
created_at    timestamptz
```

Alimentada pelo Audit Service como consumidor de eventos
([EVENT_ARCHITECTURE.md](EVENT_ARCHITECTURE.md)).

## Relações

```mermaid
erDiagram
  ACCOUNTS ||--o{ REFRESH_SESSIONS : possui
  ACCOUNTS ||--o{ CHARACTERS : possui
  CHARACTERS ||--|| CHARACTER_APPEARANCE : detalha
  CHARACTERS ||--|| CHARACTER_POSITION : detalha
  CHARACTERS ||--|| CHARACTER_STATE : detalha
  CHARACTERS ||--|| CHARACTER_STATS : detalha
  CHARACTERS ||--o| ENGINE_PROFILES : mapeia
  ACCOUNTS ||--o{ GAME_TICKETS : emite
  CHARACTERS ||--o{ GAME_TICKETS : vincula
  ACCOUNTS ||--o{ AUDIT_LOGS : referencia
```

## Consistência e concorrência

- Limite de 3 personagens: constraint única `(account_id, slot_number)` + verificação
  transacional com lock (`SELECT ... FOR UPDATE` na conta) — lock Redis é proteção
  adicional, nunca a garantia final.
- Consumo de ticket: apenas uma requisição vence (teste de concorrência obrigatório em
  [LOCAL_AUTH_TEST.md](LOCAL_AUTH_TEST.md)).
- Rotação de refresh: revogação do anterior na mesma transação da emissão do novo.
