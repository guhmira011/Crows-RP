# Arquitetura de Autenticação e Integração SkyMP — v2

> Documento canônico da especificação v2. Substitui o plano v1 (nunca materializado em
> `docs/AUTH_*.md`) preservando todos os seus requisitos de segurança. Nenhum código foi
> escrito nesta etapa; upstream, launcher e runtime permanecem intactos.

## Objetivo

Separar o domínio de identidade do domínio do jogo, reduzir o acoplamento com o SkyMP e
preparar o backend para crescer, mantendo o SkyMP apenas como engine multiplayer.

## Princípio central

```text
Launcher
    │
    ▼
Identity API
    │
    ▼
Game API
    │
    ▼
SkyMP Adapter   ← único componente que conhece profileId / userId / actorId / master / gameData
    │
    ▼
SkyMP (engine multiplayer)
```

Regras invioláveis:

1. Domínio de negócio fala apenas `accountId` e `characterId`.
2. Nenhuma rota pública retorna `profileId`.
3. Nenhuma tela do launcher conhece `profileId`.
4. Regras de negócio nunca dependem de APIs do SkyMP.
5. Troca futura de engine multiplayer = reescrever o Adapter, não Identity/Game.

## Camadas e domínios

| Camada | Documento | Responsabilidade |
|--------|-----------|------------------|
| Identity Domain | [IDENTITY_DOMAIN.md](IDENTITY_DOMAIN.md) | Contas, login, senhas, tokens, sessões, banimentos, permissões, auditoria |
| Game Domain | [GAME_DOMAIN.md](GAME_DOMAIN.md) | Personagens, posição, aparência, inventário, economia, casas, profissões, progressão |
| SkyMP Adapter | [SKYMP_ADAPTER.md](SKYMP_ADAPTER.md) | Bridge exclusivo com o engine; mapeia profileId ↔ characterId ↔ accountId |
| Player Registry | [PLAYER_REGISTRY.md](PLAYER_REGISTRY.md) | Presença online em Redis |
| Eventos | [EVENT_ARCHITECTURE.md](EVENT_ARCHITECTURE.md) | Eventos de domínio; Adapter converte eventos do engine |
| Redis | [REDIS_USAGE.md](REDIS_USAGE.md) | Estado efêmero, cache, locks, tickets ativos |

Os domínios se comunicam por serviços internos e eventos, nunca compartilhando
responsabilidades ou tabelas nas mesmas rotinas de negócio.

## O cliente não é confiável (preservado do v1)

O cliente (launcher ou cliente SkyMP) pode enviar intenções, mas nunca decide:
`accountId`, `characterId`, `profileId`, dinheiro, inventário, nível, experiência,
permissões, posição persistida, facção, cargo, propriedades, punições, itens, aparência
autorizada ou estado administrativo.

Autoridade final: **API + PostgreSQL + servidor SkyMP (via Adapter)**.

Nunca armazenar no cliente: senha, hash de senha, segredo JWT, connection string ou
credencial de serviço.

## Catálogo de serviços

| Serviço | Domínio | Responsabilidade |
|---------|---------|------------------|
| Identity Service | Identity | Criação de conta, verificação de senha, status |
| Session Service | Identity | Refresh Sessions, access tokens, rotação, revogação |
| Permission Service | Identity | Roles e grupos de permissão (futuro) |
| Audit Service | Transversal | AuditLog sem segredos |
| Character Service | Game | CRUD e seleção de personagens |
| Game Ticket Service | Game | Emitir e consumir Game Tickets |
| Player Registry Service | Game/runtime | Mapa de presença online (Redis) |
| Inventory Service | Game | Futuro (Fase 6) |
| Economy Service | Game | Futuro (Fase 5) |
| SkyMP Adapter | Integração | Único bridge com o engine |

## APIs lógicas

Mesmo processo FastAPI inicialmente, com separação lógica clara (routers/módulos):

| API | Prefixo | Consumidor |
|-----|---------|------------|
| Identity API | `/api/v1/auth/...` | Launcher |
| Character API | `/api/v1/characters/...` | Launcher |
| Game API | `/api/v1/game/...` (tickets, play intent) | Launcher |
| Internal API | `/internal/v1/...` (service key) | SkyMP Adapter |
| Admin API | `/api/v1/admin/...` | Launcher (RBAC) — ver [ADMIN_API.md](ADMIN_API.md) |
| Metrics API | `/health`, `/ready`, métricas | Ops |

O contrato master-compatible (`/api/servers/...`) pertence semanticamente ao **SkyMP
Adapter**, mesmo que hospedado no mesmo processo. Ver
[SKYMP_ADAPTER.md](SKYMP_ADAPTER.md).

Detalhes de request/response em [AUTH_API.md](AUTH_API.md).

## Identificadores

### UUIDv7

Padrão para novas entidades: `accountId`, `characterId`, ids de sessão, ids de linha de
ticket e de auditoria.

Justificativa: UUIDv7 embute timestamp nos bits mais significativos, gerando inserções
aproximadamente ordenadas — índices B-tree do PostgreSQL sofrem menos page splits e
mantêm melhor localidade de cache do que com UUIDv4 aleatório.

Fallback documentado: se a biblioteca/driver não oferecer UUIDv7 nativo, gerar em
aplicação (ex.: pacotes Python `uuid6` ou `uuid_utils`); em último caso, UUIDv4
temporário com nota de migração registrada em [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md).

### profileId

`profileId` **não representa o personagem**. É um identificador interno de integração
com o engine SkyMP, conhecido apenas pelo Adapter:

```text
profileId → characterId → accountId
```

O personagem canônico é `characterId` (UUIDv7). Ver [SKYMP_ADAPTER.md](SKYMP_ADAPTER.md).

## Sessões: duas entidades distintas

| Tipo | Consumidor | Papel |
|------|------------|--------|
| **Refresh Session** | Launcher ↔ Identity API | Login de longa duração, rotação de refresh token, logout |
| **Game Session** | Adapter + Player Registry | Presença no servidor de jogo após consumo do Game Ticket |

O access token da API, o refresh token e o Game Ticket são credenciais diferentes e
nunca se substituem.

## Game Ticket (resumo — detalhes em GAME_TICKET_FLOW.md)

- 32 bytes aleatórios criptograficamente seguros → Base64URL sem padding.
- Persistir somente `SHA-256(ticket)`; nunca o valor puro.
- Uso único, TTL de 30–60 s, consumo atômico, vinculado a `accountId` + `characterId` + `serverId`.
- UUID permanece apenas como `id` da linha de registro/auditoria, nunca como segredo.

## Persistência: PostgreSQL vs Redis

| | PostgreSQL | Redis |
|--|-----------|-------|
| Papel | Estado **permanente** | Estado **efêmero** / tempo real |
| Exemplos | Contas, personagens, auditoria, consumo histórico de tickets, mapeamento profile↔character persistido | Rate limit, presença, player registry, tickets ativos (TTL), locks, heartbeat de servidores, cache de contas/personagens |
| Proibido | Posição em tempo real, heartbeat, presença, sessões online | Fonte única de dados permanentes |

Detalhes operacionais em [REDIS_USAGE.md](REDIS_USAGE.md).

## Anti-cheat (pontos de extensão)

Interfaces previstas, todas retornando `ALLOW` na primeira implementação (Fase 8):

- `MovementValidator`
- `PacketValidator`
- `CombatValidator`
- `InventoryValidator`
- `PermissionValidator`

Pontos de acoplamento reservados: SkyMP Adapter (pacotes/movimento/combate) e Game
Services (inventário/permissões). O objetivo nesta versão é reservar o ponto de
extensão, não implementar detecção.

## Diagramas de fluxo

### 1. Login (Identity)

```mermaid
sequenceDiagram
  participant L as Launcher
  participant Id as IdentityAPI
  participant PG as PostgreSQL
  participant R as Redis

  L->>Id: POST /auth/login (login, password)
  Id->>R: rate limit check
  Id->>PG: busca account (username ou email normalizado)
  Id->>Id: Argon2id verify (tempo constante)
  Id->>PG: cria Refresh Session (hash do refresh)
  Id->>PG: AuditLog login_success
  Id-->>L: accessToken (memória) + refreshToken (DPAPI)
```

### 2. Criação de personagem (Game)

```mermaid
sequenceDiagram
  participant L as Launcher
  participant G as GameAPI
  participant R as Redis
  participant PG as PostgreSQL

  L->>G: POST /characters (name, slotNumber) + accessToken
  G->>R: lock slots da conta
  G->>PG: valida limite de 3 slots (transação)
  G->>PG: cria Character (characterId UUIDv7, estado inicial, spawn padrão)
  Note over G,PG: profileId de engine NÃO é criado aqui;<br/>é responsabilidade do Adapter no primeiro spawn
  G->>PG: AuditLog character_created
  G-->>L: CharacterSummary (sem profileId)
```

### 3. Geração do Game Ticket

```mermaid
sequenceDiagram
  participant L as Launcher
  participant G as GameAPI
  participant R as Redis
  participant PG as PostgreSQL

  L->>G: POST /game/tickets (characterId selecionado)
  G->>PG: valida posse do personagem pela conta
  G->>G: gera 32 bytes CSPRNG → Base64URL
  G->>R: SETEX ticket:{sha256} → {accountId, characterId, serverId} TTL 60s
  G->>PG: registra emissão (hash, status=pending) p/ auditoria
  G-->>L: { ticket, expiresAt, server: {address, port} }
```

### 4. Autenticação SkyMP (via Adapter)

```mermaid
sequenceDiagram
  participant C as ClienteSkyMP
  participant S as ServidorSkyMP
  participant Ad as SkyMPAdapter
  participant G as GameAPI
  participant R as Redis

  C->>S: loginWithSkympIo { gameData.session = ticket }
  S->>Ad: GET /api/servers/{serverId}/sessions/{ticket}
  Ad->>G: consume atômico (Redis GETDEL + registro em PG)
  alt ticket válido
    G-->>Ad: { accountId, characterId }
    Ad->>Ad: resolve/aloca profileId interno do characterId
    Ad-->>S: { user: { id: profileId } }
    S->>S: spawnAllowed → setUserActor
    Ad->>R: registra Game Session no Player Registry
    Ad->>G: evento PlayerAuthenticated / CharacterSpawned
  else inválido/expirado/reusado
    Ad-->>S: 404
    S->>C: loginFailedSessionNotFound
  end
```

### 5. Desconexão

```mermaid
sequenceDiagram
  participant S as ServidorSkyMP
  participant Ad as SkyMPAdapter
  participant R as Redis
  participant G as GameAPI

  S->>Ad: disconnect(userId)
  Ad->>R: remove entrada do Player Registry
  Ad->>G: evento PlayerDisconnected (accountId, characterId)
  G->>G: persiste estado final relevante (CharacterSaved)
```

### 6. Reconexão

```mermaid
sequenceDiagram
  participant L as Launcher
  participant G as GameAPI
  participant Ad as SkyMPAdapter
  participant R as Redis

  Note over L: ticket antigo já consumido — inutilizável
  L->>G: POST /game/tickets (novo ticket para o mesmo characterId)
  G->>R: verifica presença ativa no Player Registry
  alt Game Session ativa para o personagem
    G->>Ad: solicita kick da sessão anterior (política single-session)
    Ad->>Ad: mp.kick(userId antigo)
  end
  G-->>L: novo ticket
  Note over L,Ad: fluxo 3 e 4 repetem normalmente
```

### 7. Persistência (Redis vs PostgreSQL)

```mermaid
flowchart LR
  subgraph runtime [Tempo real - Redis]
    presence[Presenca online]
    registry[Player Registry]
    tickets[Tickets ativos TTL]
    locks[Locks]
    hb[Heartbeat servidores]
    cache[Cache contas e personagens]
  end

  subgraph durable [Permanente - PostgreSQL]
    accounts[Accounts]
    chars[Characters e sub-entidades]
    sessions[Refresh Sessions]
    ticketlog[Historico de tickets]
    audit[AuditLog]
    mapping[Mapa profileId x characterId]
  end

  registry -->|snapshot periodico e eventos| chars
  tickets -->|consumo registrado| ticketlog
  cache -->|invalidate on write| accounts
```

## Roadmap (Fases 1–10)

Ver [ROADMAP.md](ROADMAP.md). O marco técnico do v1 (conta → ticket → spawn →
rejeitar sem ticket) corresponde à conclusão das Fases 1–4.

## Documentos relacionados

- [IDENTITY_DOMAIN.md](IDENTITY_DOMAIN.md)
- [GAME_DOMAIN.md](GAME_DOMAIN.md)
- [SKYMP_ADAPTER.md](SKYMP_ADAPTER.md)
- [PLAYER_REGISTRY.md](PLAYER_REGISTRY.md)
- [EVENT_ARCHITECTURE.md](EVENT_ARCHITECTURE.md)
- [REDIS_USAGE.md](REDIS_USAGE.md)
- [AUTH_API.md](AUTH_API.md)
- [AUTH_THREAT_MODEL.md](AUTH_THREAT_MODEL.md)
- [GAME_TICKET_FLOW.md](GAME_TICKET_FLOW.md)
- [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md)
- [SKYMP_EXTERNAL_AUTH_INTEGRATION.md](SKYMP_EXTERNAL_AUTH_INTEGRATION.md)
- [LOCAL_AUTH_TEST.md](LOCAL_AUTH_TEST.md)
- [ROADMAP.md](ROADMAP.md)
