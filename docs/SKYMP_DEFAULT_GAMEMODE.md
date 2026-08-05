# SkyMP Default Gamemode

## O que é carregado

No runtime local:

```text
Gamemode path is ".../build/dist/server/gamemode.js"
```

Conteúdo atual do artefato:

```javascript
// placeholder gamemode for local offline server
```

Ou seja: **não há lógica de spawn/login no gamemode padrão local**.

## O que realmente trata a conexão

Sistemas TypeScript embutidos em `skymp5-server` (sempre inicializados):

| Sistema | Papel na conexão |
|---------|------------------|
| MetricsSystem | Métricas |
| MasterClient | Anúncio no master (skip/limitado em offline) |
| **Spawn** | `spawnAllowed` → create/load actor, `setUserActor`, race menu |
| **Login** | `loginWithSkympIo` → emite `spawnAllowed` |
| DiscordBanSystem | Desabilitado em offline |
| MasterApiBalanceSystem | Limpa sessão no connect |

Ordem de log típica:

```text
Initialized MetricsSystem
Initialized MasterClient
Initialized Spawn
Initialized Login
Initialized DiscordBanSystem
Initialized MasterApiBalanceSystem
AttachSaveStorage ...
Gamemode path is "..."
Server resources folder is listening on 3000
```

## Eventos

| Evento | Emitido por | Consumido por |
|--------|-------------|---------------|
| `spawnAllowed(userId, profileId, roles, discordId?)` | Login | Spawn |
| `userAssignSession` | Login (online) | outros |

## Na conexão: o que o placeholder faz

Nada. Spawn/Login nativos bastam para:

1. Criar actor (`ff000000` na 1ª vez para profileId=1).
2. Associar ao `userId`.
3. Abrir race menu se personagem novo.
4. Usar `startPoints` default se não houver no JSON.

## O que falta para “spawnar” no sentido de jogar

Não falta um pacote de gamemode SweetPie para o **primeiro join offline**. Falta, no cliente:

- completar o **race menu** (novo personagem);
- estar no mundo do jogo com plugin JS estável;
- processar `CreateActor` / sync.

Persistência: `AttachSaveStorage` com `world` file; na sessão Etapa 4: `loaded 0 ChangeForms (Including 0 player characters)` antes do join — personagem criado em memória na sessão.

## Arquivos obrigatórios (servidor local)

| Arquivo | Obrigatório? |
|---------|--------------|
| `server-settings.json` | Sim |
| `dist_back/skymp5-server.js` + `scam_native.node` | Sim |
| `gamemode.js` | Path deve existir; conteúdo pode ser placeholder |
| `data/` | Servido via HTTP; master/ESMs via `loadOrder` |
| SweetPie / gamemode completo | Não para join offline básico |

## Conclusão

O servidor **não** depende do gamemode placeholder para transformar conexão em jogador com actor. Depende de **Login + Spawn** + credenciais offline (`profileId`).
