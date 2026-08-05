# Contratos da API — Especificação v2

> Documento canônico (não existia versão v1 em arquivo). Alinhado a
> [AUTH_ARCHITECTURE_V2.md](AUTH_ARCHITECTURE_V2.md).

Todas as APIs vivem inicialmente no mesmo processo FastAPI, com separação lógica:
Identity, Character, Game, Internal, Admin (futuro), Metrics.

Nenhuma resposta pública contém `profileId`, `password_hash`, tokens de terceiros ou
chaves de serviço.

## Convenções

- IDs: UUIDv7 em string.
- Datas: ISO-8601 UTC.
- Autenticação de launcher: `Authorization: Bearer <accessToken>`.
- Autenticação interna: header `X-Service-Key` (somente Adapter/servidor de jogo).
- Erros estruturados:

```json
{
  "error": {
    "code": "INVALID_CREDENTIALS",
    "message": "Usuário ou senha inválidos."
  }
}
```

### Códigos de erro iniciais

```text
INVALID_CREDENTIALS      ACCOUNT_DISABLED       ACCOUNT_BANNED
ACCOUNT_LOCKED           TOKEN_EXPIRED          TOKEN_REVOKED
CHARACTER_NOT_FOUND      CHARACTER_LIMIT_REACHED
TICKET_INVALID           TICKET_EXPIRED         TICKET_ALREADY_USED
SERVER_NOT_AUTHORIZED
```

Login falho nunca revela se o erro foi no username ou na senha.

---

## Identity API

### POST /api/v1/auth/register

```json
// request
{ "username": "lucas", "email": "lucas@example.com", "password": "uma senha longa" }
// response 201
{ "id": "uuid", "username": "lucas", "status": "active" }
```

Sem login automático no cadastro (decisão explícita: auditoria separa registro de
primeiro login e simplifica rate limit por fluxo).

### POST /api/v1/auth/login

```json
// request — login aceita username OU email
{ "login": "lucas", "password": "uma senha longa" }
// response 200
{
  "accessToken": "...",
  "expiresIn": 900,
  "refreshToken": "...",
  "account": { "id": "uuid", "username": "lucas" }
}
```

### POST /api/v1/auth/refresh

Rotação obrigatória: request com refresh corrente; response com **novo** par
access+refresh; o refresh anterior é revogado. Reuso de refresh revogado revoga a
Refresh Session inteira.

### POST /api/v1/auth/logout

Revoga a Refresh Session corrente. Response `204`.

### GET /api/v1/auth/me

```json
{ "id": "uuid", "username": "lucas", "status": "active", "createdAt": "..." }
```

---

## Character API

### GET /api/v1/characters

Lista `CharacterSummary` da conta autenticada.

```json
[ { "id": "uuid", "slotNumber": 1, "name": "Dovah", "status": "active", "lastPlayedAt": null } ]
```

### POST /api/v1/characters

```json
// request
{ "name": "Dovah", "slotNumber": 1 }
// response 201 — servidor gera id, estado inicial, spawn e status
{ "id": "uuid", "slotNumber": 1, "name": "Dovah", "status": "active" }
```

Cliente não envia `accountId` nem qualquer identificador de engine. Limite de 3
personagens ⇒ `CHARACTER_LIMIT_REACHED`.

### GET /api/v1/characters/{character_id}

Somente personagens da própria conta; caso contrário `CHARACTER_NOT_FOUND` (sem vazar
existência).

### POST /api/v1/characters/{character_id}/select

Valida posse, associa `characterId` à sessão corrente, habilita emissão de ticket.

```json
{ "id": "uuid", "name": "Dovah", "slotNumber": 1, "status": "active" }
```

### DELETE /api/v1/characters/{character_id}

Arquiva (soft delete) personagem da própria conta. Response `204`.

---

## Game API

### POST /api/v1/game/tickets

Requer personagem selecionado. Detalhes do fluxo em
[GAME_TICKET_FLOW.md](GAME_TICKET_FLOW.md).

```json
// response 201
{
  "ticket": "base64url-32-bytes",
  "expiresAt": "ISO-8601",
  "server": { "address": "127.0.0.1", "port": 4000 }
}
```

O campo `ticket` é o único momento em que o valor puro existe fora da memória do
launcher; o backend persiste apenas o hash.

---

## Internal API (service key — somente Adapter)

### POST /internal/v1/game/tickets/consume

```json
// request
{ "ticket": "base64url...", "serverId": "skyrp-local-1" }
// response 200
{
  "valid": true,
  "accountId": "uuid",
  "characterId": "uuid",
  "username": "lucas"
}
```

Consumo atômico e de uso único; segunda chamada ⇒ `TICKET_ALREADY_USED`; expirado ⇒
`TICKET_EXPIRED`; servidor não correspondente ⇒ `SERVER_NOT_AUTHORIZED`.
O `profileId` **não** aparece neste contrato de domínio — a alocação é feita nos
endpoints de profile abaixo, consumidos apenas pelo Adapter.

### POST /internal/v1/profiles/allocate

```json
// request
{ "characterId": "uuid" }
// response 200 — idempotente por characterId
{ "profileId": 12345 }
```

### GET /internal/v1/profiles/{profileId}

```json
{ "accountId": "uuid", "characterId": "uuid", "status": "active" }
```

Proteção da Internal API: chave de serviço em variável de ambiente
(`GAME_SERVER_SERVICE_KEY`), allowlist de rede local, HTTPS fora de localhost, rotação
futura. A chave nunca vai ao cliente ou launcher.

---

## Contrato master-compatible (Adapter — consumido pelo SkyMP)

Hospedado semanticamente no Adapter (ver [SKYMP_ADAPTER.md](SKYMP_ADAPTER.md)); é o
único lugar onde `profileId` cruza a fronteira, porque o engine exige:

### GET /api/servers/{serverId}/sessions/{session}

`session` = Game Ticket. Internamente: consume + allocate + registro de presença.

```json
// 200 — formato exigido pelo Login do SkyMP
{ "user": { "id": 12345, "discordId": null } }
// 404 — inválido/expirado/reusado ⇒ cliente recebe loginFailedSessionNotFound
```

### POST /api/servers/{serverId}

Heartbeat do `MasterClient` (`{ name, maxPlayers, online }`). Response `200` vazio;
alimenta `heartbeat:server:*` no Redis.

---

## Metrics API

```text
GET /health   → 200 sempre que o processo está vivo
GET /ready    → 200 somente com PostgreSQL e Redis acessíveis
```

## Rate limiting

Aplicado em `register`, `login`, `refresh` e `POST /game/tickets` — política em
[REDIS_USAGE.md](REDIS_USAGE.md).

## Observabilidade

`correlationId` aceito/propagado em todas as rotas (header `X-Correlation-Id`), fluindo
Launcher → API → Adapter → eventos. Nunca logar senha, tokens completos, ticket
completo ou chave de serviço.
