# Processo de release do Launcher

## Versão

Única fonte: `Directory.Build.props` → `SkyrimRpLauncherVersion`

SemVer: `MAJOR.MINOR.PATCH` (ex.: `0.1.0`)

## Comandos

```powershell
# 1) Publish self-contained win-x64
.\scripts\Publish-Launcher.ps1 -Version 0.1.1

# 2) Pack Velopack (Setup + nupkg + releases.{channel}.json)
.\scripts\Pack-Launcher.ps1 -Version 0.1.1 -Channel stable

# 3) Teste local/público do feed
.\scripts\Test-LauncherUpdate.ps1 -Channel beta
```

Artefatos:

- `artifacts/launcher/publish/`
- `artifacts/launcher/releases/{channel}/`
- `runtime/update-feed/` (gitignore via `runtime/`)

## Publicar no servidor

Copie o conteúdo de `artifacts/launcher/releases/{channel}/` (e `releases.{channel}.json`) para o host que responde em:

```text
http://152.243.189.244:8090/
```

Não publicar: Skyrim, staging SkyMP, `.env`, tokens, saves, logs.

## GitHub Releases (opcional)

Workflow: `.github/workflows/release-launcher.yml` (tag `v*`).

Anexar Setup, nupkgs, `releases.*.json`, notes e hashes. Sem PAT no cliente.
