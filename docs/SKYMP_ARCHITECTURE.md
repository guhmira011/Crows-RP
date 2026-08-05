# SkyMP Architecture (resumo)

Análise do repositório em `upstream/skymp` (commit `2d1ead30`).  
Informações marcadas como **Não confirmado** não puderam ser fechadas só com a leitura do repo.

## Componentes principais

| Pasta | Papel |
|-------|--------|
| `skymp5-server` | Servidor multiplayer (Node.js + addon nativo C++ `scam_native.node`) |
| `skymp5-client` | Cliente multiplayer como plugin TypeScript → JS da Skyrim Platform |
| `skyrim-platform` | Runtime C++/JS no PC do jogador (DLL + CEF + loader) |
| `skymp5-front` | Front/UI web (build opcional, `BUILD_FRONT` default OFF) |
| `skymp5-scripts` / `skymp5-functions-lib` | Scripts Papyrus / gamemode JS auxiliares |
| `papyrus-vm` | VM Papyrus (servidor/utilitários) |
| `libespm` / `serialization` / `savefile` / `viet` | Bibliotecas C++ de suporte |
| `unit` | Testes unitários C++ |
| `vcpkg` | Submódulo de dependências C++ |
| `client-deps` | Dependências empacotadas do cliente |

## O que roda no servidor

- Processo Node.js: `node dist_back/skymp5-server.js` (confirmado em `skymp5-server/CMakeLists.txt` → `launch_server.bat`).
- Addon nativo: `scam_native.node` (OUTPUT_NAME no CMake do server).
- Configuração: `server-settings.json` no diretório de trabalho do servidor.
- UI HTTP auxiliar: porta `port + 1` (ou 3000 se port=7777) — `skymp5-server/ts/ui.ts`.
- Gamemode JS: `gamemode.js` ou `./skymp5-gamemode/gamemode.js`.

## O que roda no computador do jogador

- Skyrim Special Edition (`SkyrimSE.exe`) + SKSE (esperado pelo ecossistema Skyrim Platform; **detalhe de versão SKSE: Não confirmado neste relatório**).
- Skyrim Platform: `SkyrimPlatform.dll`, `SkyrimPlatformImpl.dll`, `SkyrimPlatformCEF.exe.hidden`, etc. (`skyrim-platform` CMake / `dev_service`).
- Plugin SkyMP: `Data/Platform/Plugins/skymp5-client.js` (+ settings `skymp5-client-settings.txt`).
- O cliente **não** é um `.exe` standalone de multiplayer; é um **mod/plugin** carregado dentro do Skyrim via Skyrim Platform.

## Dependência do Skyrim

- Cliente: total — precisa da instalação SE/AE.
- Servidor: precisa dos masters ESM no `loadOrder` (`Skyrim.esm`, `Update.esm`, …). Com `-DSKYRIM_DIR`, o CMake preenche paths absolutos sob `Data/`.
- Sem `SKYRIM_DIR`: cmake funciona, mas testes ESPM pulam e ESM paths precisam ser manuais (`CONTRIBUTING.md`).

## Dependência da Skyrim Platform

- `skymp5-client` importa APIs `skyrimPlatform` e empacota JS para `Data/Platform/Plugins/`.
- Sem Skyrim Platform instalada/carregada, o plugin SkyMP não executa.

## Onde entra TypeScript

| Área | Uso |
|------|-----|
| `skymp5-server/ts` | Bootstrap do servidor, sistemas (login, spawn, master, metrics), settings |
| `skymp5-client/src` | Lógica de sync/visão/serviços do cliente |
| `skyrim-platform` | SDK/docs e plugins de exemplo |
| `skymp5-front` | UI (quando habilitado) |

Compilação TS do server: esbuild → `build/dist/server/dist_back/skymp5-server.js`.  
Cliente: webpack → `build/dist/client/Data/Platform/Plugins/skymp5-client.js`.

## Comunicação cliente ↔ servidor

- Settings do cliente: `server-ip`, `server-port` (default `127.0.0.1:7777`) em `generate_client_settings.cmake`.
- Transporte de jogo: biblioteca **SLikeNet** listada em `vcpkg.json` (típico UDP/RakNet-like).
- Há também HTTP (Koa) no server para UI/metrics/RPC HTTP.
- **Não confirmado** neste documento o mapeamento exato de cada mensagem de protocolo (nomes de packets, handshake completo).
- Conclusão prática: **teste TCP na porta 7777 ≠ protocolo SkyMP saudável**.

## Build system

- CMake ≥ 3.19, gerador VS 2022 no Windows.
- vcpkg via toolchain do submódulo.
- Yarn para pacotes Node dos subprojetos TS.
- Opções relevantes: `BUILD_CLIENT`, `BUILD_SKYRIM_PLATFORM`, `BUILD_FRONT`, `INSTALL_CLIENT_DIST` (default OFF — não copia para Skyrim automaticamente), `OFFLINE_MODE` (default ON).

## Testes

- `ctest -C <Config> --verbose` (`CONTRIBUTING.md`).
- Unit C++ em `unit/`.
- Integration JS em `misc/tests/test_*.js` (rodam `node dist_back/skymp5-server.js` via `cmake/run_integration_test.cmake`).

## Relevância para o futuro framework RP

| Componente | Relevância |
|------------|------------|
| `skymp5-server` + gamemode JS | Host da lógica de mundo / RP server-side |
| `skymp5-functions-lib` | Extensões de gamemode |
| `skymp5-client` | Sync de atores/estado no cliente |
| `skyrim-platform` | Base para UI/HUD/scripts TS no cliente |
| `skymp5-front` | Possível UI web in-game |
| Master/gateway (`gateway.skymp.net`) | Auth online oficial; em offlineMode fica desligado |

## O que NÃO misturar nesta etapa

- Não alterar upstream com lógica RP.
- Não instalar automaticamente no `Skyrim Special Edition/`.
- Launcher permanece separado; só documentar paths em `docs/LAUNCHER_SKYMP_CONFIGURATION.md`.
