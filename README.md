# Skyrim RP

## Launcher — instalação e atualização automática

O launcher usa **Velopack 1.2.0**. O usuário instala o Setup uma vez e recebe updates pelo feed:

`http://152.243.189.244:8090`

### Canais

- `stable` — público
- `beta` — testadores
- `development` — desenvolvimento

### Nova versão

```powershell
.\scripts\Publish-Launcher.ps1 -Version 0.1.1
.\scripts\Pack-Launcher.ps1 -Version 0.1.1 -Channel stable
```

### Testar update local (0.1.0 → 0.1.1)

```powershell
.\scripts\Test-LauncherUpdate.ps1 -Channel beta
```

Documentação:

- [docs/LAUNCHER_UPDATE_ARCHITECTURE.md](docs/LAUNCHER_UPDATE_ARCHITECTURE.md)
- [docs/LAUNCHER_RELEASE_PROCESS.md](docs/LAUNCHER_RELEASE_PROCESS.md)
- [docs/LAUNCHER_LOCAL_UPDATE_TEST.md](docs/LAUNCHER_LOCAL_UPDATE_TEST.md)
- [docs/CODE_SIGNING_PLAN.md](docs/CODE_SIGNING_PLAN.md)
