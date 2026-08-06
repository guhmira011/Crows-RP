# Skyrim RP – workspace

Organização do monorepo de desenvolvimento.

```text
Projeto SKYRP/
├── SkyrimRPLauncher/          # Launcher (solução .NET existente; não movida)
├── SkyrimRPLauncher.Tests/
├── upstream/skymp/            # Clone oficial SkyMP (não misturar patches RP aqui)
├── runtime/
│   ├── server/                # PID, meta, snapshot de artefatos
│   ├── client-staging/        # Cliente gerado para inspeção (+ manifest.json)
│   ├── config/                # Cópias de settings
│   └── logs/                  # Logs de build/servidor
├── docs/                      # Documentação desta etapa
└── scripts/                   # Check / Build / Start / Stop SkyMP
```

O launcher permanece na raiz para não quebrar `SkyrimRPLauncher.sln`.

## Documentos

- `docs/SKYMP_BUILD_INFO.md` – commit, remote, requisitos
- `docs/SKYMP_ARCHITECTURE.md` – componentes
- `docs/SKYMP_BUILD_TROUBLESHOOTING.md` – erros/correções
- `docs/LAUNCHER_SKYMP_CONFIGURATION.md` – campos do launcher

## Comandos úteis

```powershell
.\scripts\Check-SkyMpEnvironment.ps1
.\scripts\Build-SkyMp.ps1 -SkyrimPath "C:\...\Skyrim Special Edition" -Mode Server
.\scripts\Build-SkyMp.ps1 -SkyrimPath "C:\...\Skyrim Special Edition" -Mode Full
.\scripts\Start-SkyMpServer.ps1 -HostAddress 127.0.0.1 -Port 7777
.\scripts\Stop-SkyMpServer.ps1
```

## Stage 4

- Install/Uninstall/Start/Collect client scripts under `scripts/`
- Docs: `LOCAL_CLIENT_CONNECTION_TEST.md`, `LAUNCHER_CLIENT_INSTALLATION_PLAN.md`, `CLIENT_STAGING_VALIDATION.md`

## Stage 5

- Join diagnostic: `PLAYER_JOIN_DIAGNOSTIC.md`, `SKYMP_JOIN_FLOW.md`, `Test-SkyMpPlayerJoin.ps1`
- Server-side `PLAYER_JOINED` confirmed via `Creating character` + `logged as` (Etapa 4 logs re-read)


## Stage 6

- `Test-SkyMpPlayableClient.ps1` → `docs/PLAYABLE_CLIENT_TEST.md`
- Character/movement: `SKYMP_CHARACTER_CREATION_FLOW.md`, `SKYMP_MOVEMENT_FLOW.md`

## UI HUD (Crows RP)

- Módulo: `integration/skymp-ui/`
- Docs: `UI_ARCHITECTURE.md`, `SKYMP_UI_TRANSPORT.md`, `HUD_EVENT_CONTRACT.md`, `UI_DEPLOYMENT.md`
- Build: `integration/skymp-ui/scripts/Build-SkyMpUi.ps1`

## Black screen

- `docs/BLACK_SCREEN_DIAGNOSTIC.md`, `docs/SKYMP_BLACK_OVERLAY_ANALYSIS.md`
- Reversible: `Set-SkyMpClientEntryState.ps1`, `Set-SkyrimWindowedTestPrefs.ps1`
- Restauração: `docs/ENVIRONMENT_RESTORE_REPORT.md`
- Próximo (planeado, não feito): `docs/CLEAN_SKYRIM_TEST_PLAN.md`

