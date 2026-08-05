# Local Client Connection Test

Date: 2026-08-05 (local)

SkyMP commit: `2d1ead30`

## Environment (sanitized)

| Item | Value |
|------|--------|
| Skyrim SE | 1.6.1170.0 (AE/flatrim) |
| SKSE loader | 0.2.2.6 (`skse64_loader.exe`) |
| Skyrim path | `<Steam>/steamapps/common/Skyrim Special Edition` |
| Server | `node dist_back/skymp5-server.js` |
| Game port | UDP 7777 |
| UI port | TCP 3000 |
| Client settings | `server-ip=127.0.0.1`, `server-port=7777` |

Detailed local paths: `runtime/reports/`

## Installation

| Step | Result |
|------|--------|
| Staging validation | PASS (84/84 hashes) |
| WhatIf plan | NEW=0, IDENTICAL=68, CONFLICT=16 |
| Backup | `runtime/backups/client-install/<timestamp>/` |
| Install | 16 conflicts replaced after backup; required files hash OK; DLLs x64 |
| State | `runtime/client-install-state.json` → `Installed` |
| Uninstall WhatIf | Validated (no changes) |

## Launch

| Item | Result |
|------|--------|
| Server PID | active (node), UDP 7777 + TCP 3000 |
| Client start | `skse64_loader.exe` started |
| SKSE | `SkyrimPlatform.dll` loaded correctly |
| MpClientPlugin | listed; SKSE reported **no version data / handle 0** (warning) |

## Errors observed

1. **SkyrimPlatform JS**: `DirectoryMonitor(Data/Platform/PluginsDev) failed with code 2`  
   - Cause: missing `Data/Platform/PluginsDev`  
   - Action: directory created (justified by log). Tracked in `runtime/client-install-extra.json`.

2. **NirnLabUIPlatform** messaging listener failed (pre-existing mod ecosystem; not from this staging).

3. Server warnings: Papyrus scripts `critterSpawn*` not in script storage (non-fatal for connect).

## Connection evidence

From server stdout:

```text
ServerState::Connect: assigning guid for userId=1: guid=...
connect 1
Connecting a user 1 with ip 127.0.0.1
```

From client `skyrim-platform.log`:

```text
Found settings file ... skymp5-client-settings.txt for plugin skymp5-client.
```

## Level reached

**CONNECTED**

- CLIENT_STARTED: yes (SKSE + Platform loaded, game ran)
- CONNECTION_ATTEMPTED: yes
- CONNECTED: yes (server assigned userId + IP 127.0.0.1)
- PLAYER_JOINED: **not confirmed** (no clear spawn/character join markers beyond connect)
- MULTIPLAYER_VALIDATED: no (single client only)

## Scripts added

- `scripts/Install-SkyMpClient.ps1`
- `scripts/Uninstall-SkyMpClient.ps1`
- `scripts/Start-SkyMpClient.ps1`
- `scripts/Collect-SkyMpClientLogs.ps1`
- `scripts/Test-LocalSkyMpClient.ps1`
- `scripts/SkyMpClientCommon.ps1`

## Restore

```powershell
.\scripts\Uninstall-SkyMpClient.ps1
```

Upstream: unchanged.
