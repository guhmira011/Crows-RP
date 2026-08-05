# Integração de Autenticação Externa com o SkyMP — Especificação v2

> Documento canônico (não existia versão v1 em arquivo; os achados da Fase A estão
> preservados aqui). Papel arquitetural do Adapter em
> [SKYMP_ADAPTER.md](SKYMP_ADAPTER.md). Upstream permanece **intacto**.

## Achados da Fase A (código real do upstream, commit `2d1ead30`)

### Fluxo de login do servidor

Arquivo: `upstream/skymp/skymp5-server/ts/systems/login.ts` (classe `Login`).

O cliente, após `connectionAccepted`, envia um `CustomPacket`:

```json
{ "customPacketType": "loginWithSkympIo", "gameData": { ... } }
```

Comportamento por configuração:

| Config | gameData | Resultado |
|--------|----------|-----------|
| `offlineMode: true` | `profileId` (number) | `spawnAllowed` **sem validação** — cliente escolhe o ID |
| `offlineMode: false` | `session` (string) | `GET {master}/api/servers/{masterKey}/sessions/{session}` → `{ user: { id } }` → `spawnAllowed(user.id)` |
| qualquer | inválido | "No credentials found in gameData" — sem spawn |

Falha na validação online ⇒ cliente recebe `loginFailedSessionNotFound`.

### Spawn e associação userId ↔ actor

Arquivo: `upstream/skymp/skymp5-server/ts/systems/spawn.ts` — no `spawnAllowed`:
`getActorsByProfileId(profileId)` reutiliza actor existente ou `createActor(...)` +
`setUserActor(userId, actorId)` + RaceMenu para actor novo.

### Hooks disponíveis para módulo externo (gamemode)

Sem fork, via `gamemodePath` em `server-settings.json`:

- `mp.on("connect" | "disconnect" | "customPacket", ...)`
- `mp.onLoginAttempt = (profileId) => boolean` — chamado **apenas no caminho online**,
  após a resposta do master; retorno `false` ⇒ `loginFailedBanned`
- `mp._onSpawnAllowed(userId, profileId, roles, discordId)` — spawn manual
- `mp.kick(userId)` — fecha a conexão
- `mp.getUserByActor` / `mp.getActorsByProfileId` / `mp.setUserActor`

Systems nativos (`Login`, `Spawn`, `MasterClient`) são hardcoded em `index.ts`; módulo
externo não se registra como System — o gancho é o gamemode.

### Heartbeat

`upstream/skymp/skymp5-server/ts/systems/masterClient.ts` envia
`POST {master}/api/servers/{masterKey}` com `{ name, maxPlayers, online }` a cada ~5 s
quando `offlineMode: false`.

### Lado cliente

- `authService.ts`: com `gameData.profileId` inteiro em
  `skymp5-client-settings.txt` ⇒ login offline automático; sem ele ⇒ UI Discord e
  session persistida em `Data/Platform/PluginsNoLoad/auth-data-no-load.js`
  (`//` + JSON com campo `session`).
- O valor de `session` é enviado como está ao servidor — o wire format já é genérico.
- `skympClient.ts` despeja settings inteiros no console ⇒ **nunca** colocar segredo em
  `skymp5-client-settings.txt`.

## Ponto exato de integração (decisão v2)

**Estratégia master-compatible**: o backend (semanticamente, o SkyMP Adapter) emula o
contrato master que o `Login` já consome. Sem fork, sem patch.

```mermaid
sequenceDiagram
  participant C as ClienteSkyMP
  participant S as ServidorSkyMP
  participant Ad as AdapterBackend

  C->>S: loginWithSkympIo gameData.session = GameTicket
  S->>Ad: GET /api/servers/{serverId}/sessions/{ticket}
  Ad->>Ad: consumo atomico + profileId do mapeamento
  Ad-->>S: { user: { id: profileId, discordId: null } }
  S->>S: spawnAllowed(profileId) → setUserActor
```

Configuração do servidor (runtime, **não** upstream):

```json
{
  "offlineMode": false,
  "master": "http://127.0.0.1:8080",
  "masterKey": "<GAME_SERVER_ID>"
}
```

Sem `discordAuth` (evita dependência do Discord no login).

Por que este ponto:

1. `Login` já valida `gameData.session` contra o master — basta o Adapter responder o
   mesmo contrato.
2. Cliente sem ticket válido nunca recebe `spawnAllowed` (o caminho offline fica
   desativado com `offlineMode: false`).
3. `profileId` passa a ser decidido pelo backend (resposta do GET), não pelo cliente.

## Papel do módulo `integration/skymp-auth` (gamemode)

Complementa a validação master-compatible:

| Responsabilidade | Hook |
|------------------|------|
| Rejeitar profile sem mapeamento válido / conta banida | `mp.onLoginAttempt(profileId)` |
| Registrar presença ao autenticar | eventos + Player Registry ([PLAYER_REGISTRY.md](PLAYER_REGISTRY.md)) |
| Limpar registry no disconnect | `mp.on("disconnect")` |
| Kick de sessão duplicada / política | `mp.kick(userId)` |
| Converter eventos engine → domínio | ver [EVENT_ARCHITECTURE.md](EVENT_ARCHITECTURE.md) |

O módulo não armazena senha e não conhece regras de negócio — apenas integração.

## Canal do ticket até o cliente

Confirmado na Fase A: o único transporte nativo é `gameData.session`. Entrega
launcher → cliente pelo canal provisório de arquivo one-shot
(`auth-data-no-load.js` + `%LocalAppData%\SkyrimRP\Session\game-ticket.json`) —
detalhes e restrições em [GAME_TICKET_FLOW.md](GAME_TICKET_FLOW.md).

Limitação stock: sem `profileId` nos settings, o cliente exibe a UI Discord e requer
clique em Play (a session já estará no disco). Um helper de cliente
(fora do upstream, em staging) pode emitir `authAttempt` automaticamente — planejado
para a Fase 3 do [ROADMAP.md](ROADMAP.md).

## O que é proibido nesta integração

- Editar qualquer arquivo em `upstream/skymp/`.
- Usar `offlineMode: true` em ambiente com jogadores reais.
- Confiar em `gameData.profileId` do cliente.
- Colocar ticket em settings, argv, logs ou URLs.
- Chave de serviço (`GAME_SERVER_SERVICE_KEY`) fora do ambiente do servidor.
