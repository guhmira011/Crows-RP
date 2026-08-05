# SkyMP Build Info

Informações do repositório oficial clonado neste workspace.

## Repositório

| Campo | Valor |
|-------|--------|
| Remote URL | `https://github.com/skyrim-multiplayer/skymp.git` |
| Local path | `upstream/skymp` |
| Branch | `main` |
| Commit | `2d1ead30a7f1a40b5e0b90cc6f0a0a62dbeeb418` |
| Commit date | `2026-07-21T21:55:41+05:00` |
| Commit subject | `internal: bump axios from 1.16.0 to 1.18.0 in /skymp5-server (#2785)` |
| Alterações locais | Nenhuma no momento da clonagem |

## Submódulos

| Path | URL | Commit |
|------|-----|--------|
| `vcpkg` | `https://github.com/microsoft/vcpkg.git` | `cb2981c4e03d421fa03b9bb5044cd1986180e7e4` (tag aproximada 2026.03.18) |

Clonado com: `git clone --recurse-submodules`

## Fontes usadas para requisitos

Prioridade seguida:

1. `README.md`
2. `CONTRIBUTING.md`
3. Scripts CMake / `build.sh`
4. `package.json` (skymp5-server, skymp5-client, …)
5. `CMakeLists.txt` raiz
6. `Dockerfile` / workflows `.github`
7. Código (`settings.ts`, `generate_*_settings.cmake`)

## Requisitos extraídos (Windows)

Fonte: `CONTRIBUTING.md` + `CMakeLists.txt`

| Ferramenta | Exigido |
|------------|---------|
| Node.js | 17.x (pode funcionar em outras; ambiente local: ver Check script) |
| Yarn | via `npm install --global yarn` |
| CMake | ≥ 3.19 |
| Visual Studio | **2022** (gerador `Visual Studio 17 2022`; 2019+ não suportado) |
| .NET Framework SDK | ≥ 4.6.0 (workload .NET desktop) |
| Python | 3.9.x |
| Disco | ~22 GB |
| RAM | ~4 GB |
| Skyrim SE | opcional para cmake; necessário para testes ESPM e loadOrder completo |

## Artefatos esperados (documentação oficial)

Fonte: `CONTRIBUTING.md` — *"All build artifacts would be placed into `build/dist`."*

- Servidor: `build/dist/server/` (entrada confirmada em CMake: `node dist_back/skymp5-server.js`)
- Cliente: `build/dist/client/` (plugin em `Data/Platform/Plugins/skymp5-client.js`)

## Porta padrão

Confirmada em:

- `skymp5-server/ts/settings.ts` → `port = 7777`
- `cmake/scripts/generate_server_settings.cmake` → `"port": "7777"`
- `cmake/scripts/generate_client_settings.cmake` → `"server-port": "7777"`

## Offline mode

CMake option `OFFLINE_MODE` default **ON** (`CMakeLists.txt`), gera `offlineMode: true` no `server-settings.json`.
