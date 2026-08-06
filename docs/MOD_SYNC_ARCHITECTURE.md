# Mod Sync — Arquitetura

## Separação de pacotes

| Fluxo | Local | Remoto |
|-------|-------|--------|
| Launcher | install Velopack | `releases.{channel}.json` em `:8090` |
| Cliente SkyMP | `%LocalAppData%\CrowsRP\ClientProfile\` | `:8090/client/` |
| Modlist | `%LocalAppData%\CrowsRP\Mods\` | `:8090/mods/` |

Não misturar ZIPs do launcher/cliente com mods do Skyrim.

## Pipeline no launcher

```
JOGAR
  → OfficialClientPackageService
  → ClientProfileService
  → ModSyncService.EnsureModsReadyAsync
       → ModlistFeedService
       → ModSyncPlanner
       → ModDownloadService + ModPackageService
       → ModInstallationService (transação)
       → PluginLoadOrderService
       → ModValidationService
  → GameTicket + SKSE
```

## Serviços

- `IModlistFeedService` — baixa/valida `modlist.json`
- `IModSyncPlanner` — classifica mods e gera plano
- `IModDownloadService` — HTTP com retry, resume, SHA-256
- `IModPackageService` — cache + extração segura
- `IModInstallationService` — staging → backup → install → rollback
- `IPluginLoadOrderService` — `plugins.txt` / `loadorder.txt`
- `IModSyncService` — fachada usada pelo `MainViewModel`

## Paths locais

`%LocalAppData%\CrowsRP\Mods\{manifests,downloads,packages,cache,staging,quarantine,backups,state,logs}`

A pasta do Skyrim nunca é usada como cache de download.

## Canais

`stable` | `beta` | `development` — `AppConfig.ModlistChannel` independente de `UpdateChannel` (default alinhado).

## v1

Um ZIP completo por mod + manifesto com SHA-256. Estrutura `files/<sha256>` reservada para downloads por arquivo no futuro.
