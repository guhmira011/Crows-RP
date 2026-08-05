# Arquitetura de atualização do Launcher

## Velopack

- Pacote NuGet: **Velopack 1.2.0**
- Ferramenta CLI: `vpk` 1.2.0
- PackId: `SkyrimRP.Launcher`
- Inicialização: `Program.Main` → `VelopackApp.Build().SetArgs(args).Run()` antes do WPF

## Camadas

| Camada | Tipo |
|--------|------|
| UI / ViewModel | `MainViewModel` — prompt, progresso, bloqueio de JOGAR |
| Serviço | `IApplicationUpdateService` / `VelopackApplicationUpdateService` |
| Cliente | `IVelopackUpdateClient` / `VelopackUpdateClient` (abstrai Velopack) |
| Política | `ILauncherVersionPolicyService` → `GET /api/v1/launcher/version-policy` (cliente pronto; backend opcional) |

O ViewModel **não** referencia tipos Velopack.

## Fonte de updates

Padrão (IP público):

```text
http://152.243.189.244:8090
```

Config (`%AppData%\SkyrimRP\Launcher\config.json`):

```json
{
  "UpdateChannel": "stable",
  "UpdateSource": "http://152.243.189.244:8090"
}
```

GitHub Releases também é suportado se `UpdateSource` contiver `github.com` (`GithubSource`, sem token embutido).

## Canais

- `stable` — usuários
- `beta` — testadores
- `development` — dev local

O canal da instalação é o usado no `vpk pack --channel`. Troca manual só com `AllowChannelSelection: true`.

## Dados preservados

Fora da pasta `current` do Velopack:

- `%AppData%\SkyrimRP\Launcher\` (config, logs)
- `%LocalAppData%\SkyrimRP\` (session/tickets)

## Fluxo

```text
Abrir launcher → UI normal
    → CheckForUpdatesAsync (background)
    → prompt opcional/obrigatório
    → DownloadUpdateAsync (progresso %)
    → ApplyUpdateAndRestartAsync (Velopack)
```
