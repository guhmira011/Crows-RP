# SkyMP Adapter — Especificação v2

> Parte da especificação v2. Visão geral em
> [AUTH_ARCHITECTURE_V2.md](AUTH_ARCHITECTURE_V2.md). Base técnica dos hooks em
> [SKYMP_EXTERNAL_AUTH_INTEGRATION.md](SKYMP_EXTERNAL_AUTH_INTEGRATION.md).

## Papel

O SkyMP Adapter é o **único** componente do sistema que conhece:

- `profileId`
- `userId` (slot de conexão do engine)
- `actorId` / `actorFormId`
- Fluxo Login + Spawn do SkyMP
- Hooks do gamemode (`mp.on`, `onLoginAttempt`, `_onSpawnAllowed`, `kick`)
- Eventos do SkyMP (connect, disconnect, customPacket)
- Contrato master (`/api/servers/{key}/sessions/{session}`, heartbeat)
- `gameData`

Todo o restante do sistema trabalha apenas com `accountId` e `characterId`.

## Por que existe

1. **Desacoplamento**: regras de negócio nunca chamam APIs do SkyMP. Trocar de engine
   multiplayer no futuro = reescrever o Adapter, sem tocar Identity/Game.
2. **Contenção de conceitos de engine**: `profileId`, `userId` e `actorId` não vazam
   para APIs públicas, launcher ou banco de negócio.
3. **Ponto único de auditoria** da fronteira jogo ↔ backend.

## Mapeamento de identidade

```text
profileId  →  characterId  →  accountId
```

- `profileId` é um identificador **interno de integração** com o engine — não é o
  personagem. O personagem canônico é `characterId` (UUIDv7).
- O Adapter mantém (e persiste via Internal API) a tabela de mapeamento
  `profileId ↔ characterId`. Nenhuma rota pública retorna `profileId`; nenhuma tela do
  launcher o conhece.
- Alocação: no primeiro spawn de um `characterId`, o Adapter aloca um `profileId`
  inteiro (sequence no backend, via Internal API) e registra o vínculo. Reconexões
  reutilizam o mesmo `profileId`, preservando o actor salvo pelo engine
  (`getActorsByProfileId`).

## Interfaces do Adapter

### Para o SkyMP (lado engine)

Implementadas como gamemode externo (sem fork do upstream — detalhes em
[SKYMP_EXTERNAL_AUTH_INTEGRATION.md](SKYMP_EXTERNAL_AUTH_INTEGRATION.md)):

| Hook | Uso pelo Adapter |
|------|-------------------|
| Endpoint master-compat `GET /api/servers/{serverId}/sessions/{session}` | Recebe o Game Ticket como `session`; consome; devolve `{ user: { id: profileId } }` |
| `POST /api/servers/{serverId}` | Heartbeat do `MasterClient` (aceitar e registrar presença do servidor) |
| `mp.onLoginAttempt(profileId)` | Rejeitar profiles sem mapeamento válido/banidos |
| `mp.on("connect"/"disconnect")` | Registrar/limpar presença no Player Registry |
| `mp.kick(userId)` | Desconectar não autenticados ou sessões duplicadas |

O endpoint master-compat pode ser hospedado no mesmo processo FastAPI, mas pertence
semanticamente ao Adapter — não à Character API pública.

### Para o backend (lado domínio)

Consome a **Internal API** (`/internal/v1/...`, autenticada por service key):

```text
POST /internal/v1/game/tickets/consume     ticket → { accountId, characterId }
POST /internal/v1/profiles/allocate        characterId → profileId (idempotente)
GET  /internal/v1/profiles/{profileId}     profileId → { accountId, characterId, status }
POST /internal/v1/presence/...             registrar Game Session / heartbeat
```

A chave de serviço vive apenas no ambiente do servidor SkyMP/Adapter — nunca no
cliente ou launcher.

## Conversão de eventos

O Adapter converte eventos do engine em eventos de domínio
([EVENT_ARCHITECTURE.md](EVENT_ARCHITECTURE.md)) — nunca o contrário para regras de
negócio:

| Evento SkyMP | Evento de domínio |
|--------------|-------------------|
| connect (userId) | `PlayerConnected` |
| ticket consumido + spawnAllowed | `PlayerAuthenticated`, `CharacterSpawned` |
| disconnect (userId) | `PlayerDisconnected` |
| snapshot de estado (save do engine) | `CharacterSaved` |

## Registro em runtime

O Adapter alimenta o [Player Registry](PLAYER_REGISTRY.md) (Redis):

```text
userId (engine) → { accountId, characterId, profileId, serverId, connectedAt }
```

- Entrada criada após consumo do ticket com sucesso.
- Removida no disconnect.
- Consultada pela política single-session (nova conexão do mesmo personagem ⇒ kick da
  anterior).

## Política de autenticação

1. Conexão sem ticket válido nunca ganha spawn: sem `gameData.session` válida, o Login
   do engine não emite `spawnAllowed` (servidor configurado com `offlineMode: false`).
2. Ticket inválido/expirado/reusado ⇒ 404 no endpoint master-compat ⇒ cliente recebe
   `loginFailedSessionNotFound`.
3. `profileId` enviado pelo cliente é **ignorado**: o valor autoritativo vem do
   mapeamento do Adapter.
4. Falha da API interna ⇒ negar login (fail-closed) e registrar auditoria.

## Anti-cheat (pontos reservados)

`MovementValidator`, `PacketValidator` e `CombatValidator` serão plugados no Adapter na
Fase 8 (interceptação de eventos do engine). Nesta versão, apenas o ponto de extensão é
reservado; comportamento default `ALLOW`.

## O que o Adapter NUNCA faz

- Armazenar senha ou hash de senha.
- Decidir regra de negócio (dinheiro, inventário, permissão) — apenas repassa eventos.
- Expor `profileId`/`actorId` para fora da fronteira de integração.
- Confiar em `accountId`/`characterId`/`profileId` vindos do cliente.
