# Relatório — Launcher autorreparável

Data: 2026-08-05  
SkyMP fixado: `2d1ead30` (sem recompile nesta entrega).

## Problemas corrigidos

1. **Dependência de workspace** — Release usa só `official/current` + download HTTP.
2. **Mensagem SkyMpClientPath** — substituída por download / erro de conexão.
3. **Manifesto inconsistente** — regenerado a partir do disco distribuído (`FD9E…` / 1354180), não de `build/dist` (`57E9…`).
4. **Conflitos estáticos** — quarentena (não só backup) antes de sobrescrever.
5. **Settings dinâmicos** — já tratados; mantidos fora da validação por hash.

## Arquivos alterados / criados

### Launcher (C#)

- `Services/OfficialClientPackageService.cs` (novo)
- `Services/Interfaces/IOfficialClientPackageService.cs` (novo)
- `Helpers/ClientManifestValidator.cs` (novo)
- `Models/OfficialPackageModels.cs` (novo)
- `Services/ClientProfileService.cs` — resolve Release, quarentena, validate
- `Models/ClientManifestModels.cs` — Foreign/Corrupted, QuarantineDirectory
- `Models/AppConfig.cs` — `DeveloperMode`
- `Models/ProductionEndpoints.cs` — `ClientPackageFeed`
- `Services/ConfigurationService.cs` — default DeveloperMode DEBUG
- `Services/LaunchProfileService.cs` — fallback `skse64_loader.exe`
- `Configuration/ServiceCollectionExtensions.cs` — DI + HttpClient
- `ViewModels/MainViewModel.cs` — ensure package, JOGAR, UI modo prod
- `Views/MainWindow.xaml` — paths SkyMP só em DeveloperMode
- `Helpers/ClientProfilePaths.cs` — OfficialRoot, Downloads, Previous

### Scripts

- `scripts/Publish-ClientOfficialPackage.ps1` (novo)
- `scripts/Validate-OfficialClientPackage.ps1` (novo)
- `scripts/Sync-ClientOfficialPackage.ps1` (já regenerava hashes do disco)

### Testes

- `SkyrimRPLauncher.Tests/OfficialClientPackageServiceTests.cs`
- `SkyrimRPLauncher.Tests/ClientProfileServiceTests.cs` (quarentena)
- Dinâmicos existentes mantidos

### Docs

- `docs/LAUNCHER_SELF_HEALING.md`
- `docs/LAUNCHER_SELF_HEALING_REPORT.md`
- `docs/CLIENT_PROFILE_REPAIR.md`
- `docs/LAUNCHER_CLIENT_INSTALLATION_PLAN.md` (superseded)

## Arquitetura nova

Ver diagrama e fluxos em [LAUNCHER_SELF_HEALING.md](LAUNCHER_SELF_HEALING.md).

Serviços:

| Serviço | Papel |
|---------|--------|
| `IOfficialClientPackageService` | Download / extract / swap / validate package |
| `IClientProfileService` | Reparo Skyrim vs manifesto |
| `IDynamicClientConfigurationService` | Settings dinâmicos |

## Pipeline de empacotamento

```text
runtime/client-staging
  → Publish-ClientOfficialPackage.ps1
  → artifacts/client-package/content (+ manifest do disco)
  → Validate-OfficialClientPackage.ps1
  → crows-rp-client-1.0.0.zip (~160 MB comprimido)
  → runtime/update-feed/client/{package.json, zip}
  → (opcional) LocalAppData official/current
```

Pacote publicado nesta entrega:

| Campo | Valor |
|-------|--------|
| version | `1.0.0` |
| file | `crows-rp-client-1.0.0.zip` |
| sha256 | `C3CAB7AC737E839150698ACA503E191FD8F694DBB9E58569AF372DF19093232C` |
| skymp5-client.js | `FD9E7B56…` / 1354180 (bate com disco) |

## Fluxo de inicialização / reparo / atualização

- **Init:** ensure package em background  
- **JOGAR:** ensure → ticket → dinâmicos → reparo → SKSE  
- **Update cliente:** versão em `package.json` remota ≠ `package-meta.json` local → redownload full zip  

## Testes

`dotnet test` — **58 aprovados** (inclui self-healing + dinâmicos + perfil).

## Limitações restantes

- Primeira obtenção do cliente exige rede (~160 MB zip).  
- Sem delta do cliente (só full zip).  
- Feed `8090/client/` precisa estar servindo (mesmo host do Velopack).  
- SKSE deve existir na pasta do Skyrim (não vem no pacote Crows).  
- `DeveloperMode` em configs antigas salvas como `false` mesmo em DEBUG até recriar config — builds DEBUG novos já defaults `true`.  
- Servidor de jogo/SkyMP no host de produção não foi alterado nesta entrega.
