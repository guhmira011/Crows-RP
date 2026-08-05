# Identity Domain — Especificação v2

> Parte da especificação v2. Visão geral em
> [AUTH_ARCHITECTURE_V2.md](AUTH_ARCHITECTURE_V2.md).

## Responsabilidade

O Identity Domain é responsável **somente** por:

- Accounts (contas)
- Login / logout
- Password (hash, verificação, política)
- Access tokens
- Refresh tokens e Refresh Sessions
- MFA (futuro)
- Banimentos
- Permissões (roles / grupos)
- Auditoria de identidade

## O que o Identity Domain NÃO conhece

- Personagens, inventário, economia, posição, aparência, casas, profissões
- SkyMP, `profileId`, `userId` de engine, `actorId`
- Qualquer regra de gameplay

A ligação com o Game Domain acontece apenas por `accountId` (UUIDv7), via serviços
internos e eventos — nunca por join direto de regra de negócio.

## Entidade: Account

Campos da primeira implementação (herdados do v1):

```text
id                     UUIDv7
username               único, normalizado (lowercase, trim)
email                  único, normalizado (lowercase, trim)
password_hash          Argon2id — nunca retornado pela API
status                 active | disabled | banned | pending
created_at
updated_at
last_login_at
failed_login_attempts
locked_until
```

Campos **planejados** (documentados agora, implementação futura):

```text
email_verified         bool — Fase 9 (fluxo de verificação)
role                   string — Fase 9 (admin/moderador/player)
permission_group       FK futura para grupos de permissão
ban_reason             texto — motivo do banimento
ban_until              timestamp — ban temporário (null = permanente com status banned)
two_factor_enabled     bool — MFA futura
created_by             UUID — origem administrativa (null = auto-cadastro)
updated_by             UUID — última alteração administrativa
```

Regras:

- `username` e `email` únicos após normalização.
- `password_hash` nunca sai do domínio (nem em logs, nem em eventos).
- Bloqueio progressivo: `failed_login_attempts` + `locked_until` (não banir conta por IP).

## Senhas — PasswordService

Algoritmo: **Argon2id** (sem criptografia própria).

Interface:

```text
PasswordService
├── hash_password(plain) → hash
├── verify_password(plain, hash) → bool   (tempo constante)
└── needs_rehash(hash) → bool             (parâmetros desatualizados)
```

Política configurável:

- Mínimo 10 caracteres; máximo razoável (ex.: 128) sem truncar silenciosamente.
- Aceitar passphrases; sem regras artificiais de composição.
- Proteção contra timing attacks (verify sempre executa o hash).

## Tokens

| Credencial | Duração | Uso | Armazenamento |
|------------|---------|-----|---------------|
| Access token | 10–15 min | Launcher → APIs | Somente memória do launcher |
| Refresh token | dias (config) | Renovar access | DPAPI no Windows; nunca em `config.json`/texto puro |
| Game Ticket | 30–60 s | Entrar no servidor SkyMP | Nunca persistido em claro; ver [GAME_TICKET_FLOW.md](GAME_TICKET_FLOW.md) |

Regras:

- Access token com claims mínimas (`sub` = accountId, `exp`, `iss`, `aud`, `sid`).
- Refresh com **rotação obrigatória**: cada uso revoga o token anterior.
- Reuso de refresh revogado ⇒ revogar a Refresh Session inteira (suspeita de roubo).
- Nunca usar o mesmo token para API e servidor de jogo.

## Refresh Session

Entidade do Identity Domain (distinta da Game Session — ver
[AUTH_ARCHITECTURE_V2.md](AUTH_ARCHITECTURE_V2.md)):

```text
id                   UUIDv7
account_id           UUIDv7
token_hash           SHA-256 do access corrente (opcional, para revogação)
refresh_token_hash   SHA-256 — nunca texto puro
status               active | revoked | expired
created_at
expires_at
refresh_expires_at
revoked_at
last_seen_at
ip_hash              hash do IP (não IP puro)
user_agent_hash      hash do user agent
```

Launcher usa Refresh Session; servidor de jogo usa Game Session. Não se misturam.

## Endpoints (Identity API)

```text
POST /api/v1/auth/register
POST /api/v1/auth/login          (login por username OU email)
POST /api/v1/auth/refresh        (rotação)
POST /api/v1/auth/logout         (revoga Refresh Session)
GET  /api/v1/auth/me
```

Contratos completos em [AUTH_API.md](AUTH_API.md).

Regras de resposta:

- Login falho nunca informa se foi username ou senha (`INVALID_CREDENTIALS`).
- Registro não faz login automático.
- Erros estruturados: `{ "error": { "code", "message" } }`.

## Auditoria de identidade

Eventos registrados via Audit Service (sem segredos):

- `account_registered`
- `login_success` / `login_failed`
- `logout`
- `refresh_rotated` / `refresh_reuse_detected`
- `session_revoked`
- `account_locked` / `account_banned`

Nunca registrar: senha, token completo, refresh completo. Permitido: primeiros
caracteres de um hash para diagnóstico.

## Rate limiting

Aplicado via Redis (ver [REDIS_USAGE.md](REDIS_USAGE.md)) em `register`, `login` e
`refresh`. Registrar tentativas falhas; não bloquear conta permanentemente por IP.

## Fronteira com o Game Domain

```mermaid
flowchart LR
  subgraph identity [Identity Domain]
    acc[Account]
    rs[RefreshSession]
    perm[Permissions]
  end
  subgraph game [Game Domain]
    ch[Character]
    gt[GameTicket]
  end
  acc -- accountId --> ch
  acc -- accountId --> gt
  identity -. eventos de dominio .-> game
```

O Game Domain consulta o Identity apenas para: validar access token (dependência de
autenticação) e verificar status/permissões da conta. Nada de gameplay atravessa para o
Identity.
