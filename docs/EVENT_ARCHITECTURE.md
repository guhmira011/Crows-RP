# Arquitetura de Eventos — Especificação v2

> Parte da especificação v2. Visão geral em
> [AUTH_ARCHITECTURE_V2.md](AUTH_ARCHITECTURE_V2.md).

## Princípio

Os eventos de domínio são emitidos pelo **backend** (Identity/Game). O
[SkyMP Adapter](SKYMP_ADAPTER.md) apenas **converte** eventos do engine em eventos
internos — nunca o contrário para regras de negócio. Nenhum consumidor de evento
conhece `profileId`, `userId` de engine ou `actorId`.

```mermaid
flowchart LR
  skymp[SkyMP engine] -->|connect, disconnect, spawn, save| adapter[SkyMP Adapter]
  adapter -->|eventos de dominio| bus[Event Bus interno]
  identity[Identity Domain] --> bus
  game[Game Domain] --> bus
  bus --> handlers[Handlers: persistencia, auditoria, cache invalidation, presenca]
```

Implementação inicial: dispatcher interno no processo FastAPI (in-process). Broker
externo (fila) só entra na Fase 10 (escalabilidade) se necessário.

## Catálogo de eventos

| Evento | Emissor | Payload (sem segredos) | Consumidores típicos |
|--------|---------|------------------------|----------------------|
| `PlayerConnected` | Adapter | accountId?, serverId, correlationId | Auditoria |
| `PlayerAuthenticated` | Adapter | accountId, characterId, serverId | Auditoria, Player Registry |
| `CharacterSelected` | Game | accountId, characterId | Auditoria, Session Service |
| `CharacterLoaded` | Adapter | accountId, characterId, serverId | Game (estado) |
| `CharacterSpawned` | Adapter | accountId, characterId, serverId | Game (`last_played_at`), Auditoria |
| `CharacterSaved` | Adapter/Game | characterId, snapshotRef | Game (persistência PostgreSQL) |
| `PlayerDisconnected` | Adapter | accountId, characterId, serverId | Player Registry, Game (save final) |
| `InventoryChanged` | Game (futuro) | characterId, delta | Inventory Service, Auditoria |
| `MoneyChanged` | Game (futuro) | characterId, delta, motivo | Economy Service, Auditoria |
| `HousePurchased` | Game (futuro) | characterId, houseId | Economy, Auditoria |
| `JobStarted` | Game (futuro) | characterId, jobId | Jobs Service |
| `JobFinished` | Game (futuro) | characterId, jobId, resultado | Jobs Service, Economy |

`PlayerConnected` pode ocorrer antes da autenticação (connect do engine); nesse caso o
payload carrega apenas `serverId` + correlação, sem identidade.

## Envelope padrão

```json
{
  "eventId": "uuidv7",
  "eventType": "CharacterSpawned",
  "occurredAt": "ISO-8601",
  "correlationId": "uuid",
  "payload": { }
}
```

Regras:

- `correlationId` propaga Launcher → API → Adapter → eventos (observabilidade
  ponta a ponta).
- Payload nunca contém: senha, tokens, tickets, chave de serviço, IP puro.
- Eventos são fatos passados — imutáveis; handlers precisam ser idempotentes
  (`eventId` como chave de deduplicação).

## Relação com auditoria

O Audit Service é um consumidor de eventos: cada evento relevante gera uma linha de
AuditLog no PostgreSQL ([DATABASE_SCHEMA.md](DATABASE_SCHEMA.md)). Auditoria não é
emitida diretamente pelas rotas — evita divergência entre fluxo e trilha.

## Relação com persistência

- `CharacterSaved` é o gatilho de snapshot durável (Redis/engine → PostgreSQL).
- `PlayerDisconnected` dispara o save final e a limpeza do
  [Player Registry](PLAYER_REGISTRY.md).
- Cache de contas/personagens é invalidado por eventos de escrita
  ([REDIS_USAGE.md](REDIS_USAGE.md)).
