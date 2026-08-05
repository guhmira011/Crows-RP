# Launcher – Client Installation Plan (future)

Do **not** implement in the launcher yet. This documents Stage 4 learnings for a later UI/service.

## Future launcher actions

1. **Validate staging** – read `manifest.json`, verify SHA-256, reject unsafe paths.
2. **Show conflicts** – NEW / IDENTICAL / CONFLICT vs Skyrim tree.
3. **Create backup** – mirror relative paths under `runtime/backups/client-install/<ts>/`.
4. **Install client** – copy only manifest entries; verify hashes after copy.
5. **Repair files** – re-copy mismatched required files from staging.
6. **Restore / uninstall** – use `client-install-state.json` + backup-manifest.
7. **Start local server** – wrap `Start-SkyMpServer.ps1` / PID file.
8. **Start SKSE** – `skse64_loader.exe` with Skyrim working directory (not a fake SkyMP.exe).
9. **Collect logs** – SKSE + Platform + server stdout after launch window.
10. **Ensure `Data/Platform/PluginsDev`** exists (empty dir) to avoid DirectoryMonitor code 2.

## Field mapping reminder

| Launcher field | Real value |
|----------------|------------|
| SkyMpClientPath | staging root |
| SkyMpExecutable | `skse64_loader.exe` |
| SkyMpArguments | empty |
| WorkingDirectory | Skyrim SE folder |
| ServerAddress / Port | 127.0.0.1 / 7777 (also write `skymp5-client-settings.txt`) |

## Status probe

Do not treat TCP failure on 7777 as server down (UDP game port). Prefer UDP presence + TCP UI 3000 heuristics until protocol health exists.
