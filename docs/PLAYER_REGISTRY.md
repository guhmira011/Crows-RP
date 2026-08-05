# Player Registry — Especificação v2

> Parte da especificação v2. Visão geral em
> [AUTH_ARCHITECTURE_V2.md](AUTH_ARCHITECTURE_V2.md).

## Papel

O Player Registry Service mantém, em **Redis**, o estado de presença online:
quem está conectado, em qual servidor, com qual personagem. É estado efêmero — o
PostgreSQL nunca guarda presença (ver [REDIS_USAGE.md](REDIS_USAGE.md)).

## Quem escreve e quem lê

| Ator | Operação |
|------|----------|
| SkyMP Adapter | Cria entrada após consumo do ticket; remove no disconnect; heartbeat |
| Game API | Consulta presença (ex.: personagem já online? servidor cheio?) |
| Session Service | Revogação de conta ⇒ solicitar kick via Adapter |
| Admin API (futuro) | Listar online, kick administrativo |

O launcher e o cliente **nunca** acessam o registry diretamente.

## Modelo de dados (Redis)

Chaves lógicas (prefixos ilustrativos; definição final na implementação):

```text
presence:user:{accountId}        → { characterId, serverId, engineUserId, connectedAt, lastSeenAt }
presence:character:{characterId} → accountId            (índice reverso p/ single-session)
presence:server:{serverId}       → SET de accountId     (online por servidor)
heartbeat:server:{serverId}      → timestamp TTL        (servidor vivo)
```

Todas as chaves de presença têm TTL renovado por heartbeat; queda do Adapter ⇒
expiração automática (não fica presença fantasma).

## Game Session

A entrada no registry **é** a materialização da Game Session (distinta da Refresh
Session do launcher — ver [IDENTITY_DOMAIN.md](IDENTITY_DOMAIN.md)):

```text
GameSession (runtime, Redis)
├── accountId
├── characterId
├── profileId        (interno; só o Adapter interpreta)
├── serverId
├── engineUserId     (slot volátil do engine)
├── connectedAt
└── lastSeenAt
```

Auditoria durável (login/logout de jogo) vai para o AuditLog no PostgreSQL via
eventos; o registro em si não é persistido.

## Política single-session

1. Emissão de novo Game Ticket verifica `presence:character:{characterId}`.
2. Se existir Game Session ativa: solicitar kick da conexão anterior via Adapter e só
   então autorizar a nova (reconexão — diagrama 6 de
   [AUTH_ARCHITECTURE_V2.md](AUTH_ARCHITECTURE_V2.md)).
3. Duas sessões simultâneas do mesmo personagem nunca são válidas.

## Ciclo de vida

```mermaid
stateDiagram-v2
  [*] --> Pending: ticket emitido
  Pending --> Online: ticket consumido + spawnAllowed
  Pending --> [*]: ticket expira sem uso
  Online --> Online: heartbeat renova TTL
  Online --> [*]: disconnect ou TTL expirado
```

## Falhas

| Cenário | Comportamento |
|---------|---------------|
| Redis indisponível | Fail-closed para emissão de tickets; presença é reconstruível pelo Adapter |
| Adapter cai | TTLs expiram; registry se limpa sozinho |
| Servidor de jogo cai | `heartbeat:server` expira; presenças daquele servidor são varridas |
| Disconnect não recebido | TTL da presença expira (lastSeenAt) |
