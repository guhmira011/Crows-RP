# Configuração do Launcher para SkyMP

Valores **confirmados** após build local (commit `2d1ead30`).  
Launcher **não** foi modificado nesta etapa.

## Como o cliente inicia (confirmado)

O cliente multiplayer **não** é um `.exe` próprio. É:

1. `skse64_loader.exe` (presente na instalação local do Skyrim)
2. que carrega `Data/SKSE/Plugins/SkyrimPlatform.dll`
3. que executa plugins em `Data/Platform/Plugins/`, inclusive `skymp5-client.js`

Artefatos gerados em:

- Build: `upstream/skymp/build/dist/client/`
- Staging (inspeção, sem tocar no Skyrim): `runtime/client-staging/`

## Campos do launcher

### SkyMpClientPath

| | |
|--|--|
| Valor | `C:\Projeto SKYRP\runtime\client-staging` |
| Status | **Confirmado** |
| Observação | Conteúdo espelha `build/dist/client` + `manifest.json` |

### SkyMpExecutable

| | |
|--|--|
| Valor recomendado (bootstrap) | `C:\Program Files (x86)\Steam\steamapps\common\Skyrim Special Edition\skse64_loader.exe` |
| Status | **Confirmado** localmente (arquivo existe na install do usuário) |
| Alternativa | `...\SkyrimSE.exe` (sem SKSE o Platform não carrega) |
| NÃO usar | um `.exe` inventado do SkyMP — não existe no dist |

### SkyMpArguments

| | |
|--|--|
| Valor | *(vazio)* |
| Status | **Confirmado** para o fluxo padrão; IP/porta ficam em `skymp5-client-settings.txt` |

### WorkingDirectory / SkyMpWorkingDirectory

| | |
|--|--|
| Valor | `C:\Program Files (x86)\Steam\steamapps\common\Skyrim Special Edition` |
| Status | **Confirmado** |

### ServerAddress

| | |
|--|--|
| Valor | `127.0.0.1` |
| Status | **Confirmado** (`skymp5-client-settings.txt` gerado) |

### ServerPort

| | |
|--|--|
| Valor | `7777` |
| Status | **Confirmado** |
| Protocolo de jogo | **UDP** (netstat: `UDP 0.0.0.0:7777` no processo node) |
| UI HTTP | TCP `3000` (port+1 / especial para 7777) |

## Servidor

| Item | Valor | Status |
|------|--------|--------|
| Comando | `node dist_back/skymp5-server.js` | Confirmado |
| Workdir | `upstream/skymp/build/dist/server` | Confirmado |
| Wrapper | `scripts/Start-SkyMpServer.ps1` | Nosso |
| Native | `scam_native.node` | Confirmado |
| Config | `server-settings.json` (`offlineMode: true`, `port: 7777`) | Confirmado |
| PID file | `runtime/server/skymp-server.pid` | Nosso |

## Exemplo de preenchimento futuro no launcher

```text
SkyMpClientPath      = C:\Projeto SKYRP\runtime\client-staging
SkyMpExecutable      = C:\Program Files (x86)\Steam\steamapps\common\Skyrim Special Edition\skse64_loader.exe
SkyMpArguments       =
SkyMpWorkingDirectory= C:\Program Files (x86)\Steam\steamapps\common\Skyrim Special Edition
ServerAddress        = 127.0.0.1
ServerPort           = 7777
```

## Alterações futuras necessárias no launcher

1. Entender que “JOGAR SkyMP” = aplicar staging (opt-in) + iniciar **SKSE**, não um exe SkyMP.
2. Atualizar `skymp5-client-settings.txt` a partir de `ServerAddress`/`ServerPort`.
3. Validar via `runtime/client-staging/manifest.json`.
4. Status: TCP 7777 pode falhar mesmo com servidor OK (porta é UDP); considerar probe UDP ou TCP na UI 3000 como heurística.
5. Nunca instalar automaticamente em `Skyrim Special Edition/` sem confirmação explícita do usuário.
