# SkyMP Join Flow (CONNECTED → PLAYER_JOINED)

Commit analisado: `2d1ead30` (upstream/skymp).

## Resumo

A conexão UDP sozinha **não** coloca o jogador no mundo. Após `ServerState::Connect`, o cliente deve autenticar (`loginWithSkympIo`). Em `offlineMode`, o Spawn system nativo (TypeScript do servidor) cria ou carrega o actor e associa `userId` → `actorId`. O gamemode placeholder **não** é obrigatório para esse passo.

## Ordem dos eventos

```text
[Cliente] Auth offline (profileId em settings) OU Discord/master
[Cliente] NetworkingService.connect(ip, port)
[Servidor] ServerState::Connect → userId + guid
[Cliente] connectionAccepted
[Cliente] CustomPacket loginWithSkympIo { gameData: { profileId } | { session } }
[Servidor] Login.customPacket → emit("spawnAllowed", ...)
[Servidor] Spawn: createActor OU load character → setUserActor → setRaceMenuOpen(true) se novo
[Servidor] Log: "Creating character <hex>" OU "Loading character <hex>"
[Servidor] Log: "<userId> logged as <profileId>"
[Cliente] CreateActorMessage (isMe) + SetRaceMenuOpen
[Cliente] Menu de raça / aparência (novo personagem)
[Cliente] Após fechar race menu → sync no mundo (spawnPoint)
```

## Lado cliente

| Etapa | Onde | Notas |
|-------|------|--------|
| Settings | `Data/Platform/Plugins/skymp5-client-settings.txt` | `server-ip`, `server-port`, `gameData.profileId` |
| Offline auth | `authService.ts` | Se `profileId` é inteiro → `authAttempt` local, **sem** UI Discord |
| Online auth | `authService.ts` + CEF | Discord OAuth via master; **não** usa HTTP :3000 do servidor de jogo |
| Connect | `skympClient.ts` / `networkingService` | Via `MpClientPlugin` carregado pelo SkyrimPlatform |
| Login packet | após `connectionAccepted` | `loginWithSkympIo` |
| Actor próprio | `createActorMessage` com `isMe` | Fecha foco do browser; race menu se aberto |

Arquivos-chave:

- `skymp5-client/src/services/services/authService.ts`
- `skymp5-client/src/services/services/skympClient.ts`
- `skyrim-platform/.../MpClientPluginApi.cpp` (LoadLibrary da DLL)

## Lado servidor

| Etapa | Onde | Logs esperados |
|-------|------|----------------|
| Connect | C++ ServerState | `ServerState::Connect: assigning guid for userId=N` |
| Systems notify | TS | `connect N` |
| Login | `systems/login.ts` | `Connecting a user N with ip ...` |
| Offline OK | `login.ts` | `N logged as <profileId>` + `spawnAllowed` |
| Offline mismatch | `login.ts` | `The server is in offline mode, the client is NOT` (session sem profileId) |
| Sem credenciais | `login.ts` | `No credentials found in gameData` — **fluxo para aqui** |
| Spawn novo | `systems/spawn.ts` | `Creating character <hex>` |
| Spawn existente | `systems/spawn.ts` | `Loading character <hex>` |
| Associação | `spawn.ts` | `setUserActor` + opcional `setRaceMenuOpen(true)` |
| Disconnect | | `disconnect N` |

## Mensagens / eventos

| Nome | Direção | Papel |
|------|---------|--------|
| UDP connect | C→S | Aloca `userId`/`guid` |
| `loginWithSkympIo` | C→S | Auth |
| `spawnAllowed` | interno S | Login → Spawn |
| `CreateActor` | S→C | Estado do actor (incl. `isMe`, `isRaceMenuOpen`) |
| `SetRaceMenuOpen` | S→C | Abre/fecha race menu |
| CustomPacket loginFailed* | S→C | Falhas Discord/ban/IP (modo online) |

## Condições obrigatórias

1. Servidor com `offlineMode: true` **e** cliente com `gameData.profileId` numérico **ou** modo online com sessão master válida.
2. Sistema Spawn inicializado (`Initialized Spawn`).
3. `startPoints` válidos (default Tamriel `0x3c` se omitidos no JSON).
4. Cliente com SkyrimPlatform + `skymp5-client.js` + `MpClientPlugin.dll` funcional (via LoadLibrary, não via SKSE Query).
5. Jogador no loop do jogo (após menu principal / save carregado o suficiente para `update`).
6. Handshake RakNet: password em `Data/Platform/Distribution/password` (quando usado pelo build) alinhado ao servidor.

`PLAYER_JOINED` **não** é uma string nativa do SkyMP — é heurística do projeto (ver scripts `Test-SkyMpPlayerJoin.ps1` / `Test-LocalSkyMpClient.ps1`).

## Pontos onde o fluxo pode parar

| Ponto | Sintoma |
|-------|---------|
| Sem `profileId` / session | Connect sem `Creating character` / `logged as` |
| Client online vs server offline | Warning “client is NOT” offline |
| Falha Discord/master | `loginFailed*` |
| JS cliente quebra cedo | Connect possível, mas sync/`CreateActor` inconsistente |
| Race menu aberto e não concluído | Actor existe no servidor; jogador ainda não “joga” no mundo |
| Gamemode ban (`onLoginAttempt`) | Ban packet |

## Evidências Etapa 4 (reanálise)

Servidor (mesmo segundo do connect):

```text
Creating character ff000000
...
1 logged as 1
```

Isso satisfaz associação user↔actor no servidor. Em seguida (~2 min): `disconnect 1`.

Cliente: erro `DirectoryMonitor(Data/Platform/PluginsDev)`; logs Platform sem traces explícitos de `CreateActor`/`Hello Multiplayer` (muitos vão ao console do jogo).
