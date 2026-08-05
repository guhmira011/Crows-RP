# SkyMP Server Runtime Config (local)

Valores confirmados no ambiente Etapa 4/5. Caminhos absolutos de Steam omitidos na versão pública.

## Confirmados

| Chave | Valor | Fonte |
|-------|--------|--------|
| `offlineMode` | `true` | `server-settings.json` / merged |
| `port` | `7777` (UDP jogo) | settings + bind |
| HTTP UI | TCP `3000` | `ui.ts` (port==7777 → 3000) |
| `maxPlayers` | `100` | settings |
| `name` | `My Server` | settings |
| `master` | `""` no arquivo; runtime ainda loga gateway default em partes | settings + MasterClient log |
| `masterKey` | efetivo `null` | “Login system assumed that null…” |
| `dataDir` | `data` | settings |
| `loadOrder` | Skyrim + Update + DG + HF + DB `.esm` | settings |
| `npcEnabled` | `false` | settings / “NPCs are disabled” |
| `gamemodePath` | `.../dist/server/gamemode.js` (placeholder) | boot log |
| Save DB | ficheiro `world`; 0 ChangeForms no boot | AttachSaveStorage |
| `startPoints` no merged JSON | ausente/`null` | merged |
| `startPoints` efetivos | **defaults do código** Tamriel `0x3c`, pos `[133857,-61130,14662]`, `angleZ` 72 | `settings.ts` (só sobrescreve se truthy) |

## Cliente (settings)

| Chave | Valor |
|-------|--------|
| `server-ip` | `127.0.0.1` |
| `server-port` | `7777` |
| `gameData.profileId` | `1` |
| `master` | `""` |

Compatível com ramo offline de `login.ts`.

## Incertos / não usados neste setup

| Item | Estado |
|------|--------|
| `discordAuth` | não configurado |
| `metricsAuth` | não configurado (metrics 401) |
| `additionalServerSettings` (GitHub merge) | não usado no JSON local mínimo |
| SweetPie / skymp5-gamemode completo | não presente |
| `uiListenHost` | default (bind UI) |

## Modo correto para receber jogadores?

Sim para **offline local**: `offlineMode: true` + cliente com `profileId`. Discord/master **não** são necessários.

## Autenticação

Offline: `profileId` no packet. Online: sessão master + opcional Discord guilds — fora do escopo atual.
