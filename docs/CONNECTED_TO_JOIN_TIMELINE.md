# Connected → Join Timeline (público)

Versão sanitizada. Detalhe local: `runtime/reports/CONNECTED_TO_JOIN_TIMELINE.md`.

## Sessão Etapa 4 (2026-08-05)

1. **~00:56** – Servidor sobe: Spawn/Login OK, offline, gamemode placeholder, HTTP 3000, 0 PCs em storage.
2. **~01:03:46** – SKSE/Platform carrega; SkyrimPlatform OK; MpClientPlugin ignorado pelo SKSE (esperado).
3. **~01:04:02** – Erro JS `PluginsDev` ausente; settings do cliente lidos.
4. **~01:04:02.892** – `ServerState::Connect` userId=1 → **CONNECTED**.
5. **~01:04:02.894** – `Creating character ff000000` + login offline → **PLAYER_JOINED (servidor)**.
6. **~01:04:02.908** – `1 logged as 1`.
7. **~01:06:02** – `disconnect 1`.

Warnings Papyrus (`critterSpawn*`) no meio do create — não bloquearam o actor.
