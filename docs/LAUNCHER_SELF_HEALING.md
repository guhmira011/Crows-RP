# Launcher autorreparável — arquitetura

O launcher Crows RP prepara o cliente oficial **sem** depender do workspace de desenvolvimento.

## Fonte oficial (produção)

```text
%LocalAppData%\CrowsRP\ClientProfile\official\current\
  manifest.json
  package-meta.json
  Data\...
```

Release **nunca** usa:

- `runtime/client-staging`
- `SkyMpClientPath` (exceto `DeveloperMode=true`)
- caminhos absolutos do desenvolvedor

## Feed HTTP do cliente

Separado do Velopack:

```text
http://152.243.189.244:8090/client/package.json
http://152.243.189.244:8090/client/crows-rp-client-<version>.zip
```

Constante: `ProductionEndpoints.ClientPackageFeed`.

## Fluxos

### Abertura do launcher

1. `EnsureOfficialPackageAsync` (background)
2. Se `official/current` válido e versão == remota → OK
3. Senão → download zip → SHA-256 → extrair → validar → swap `current`

### JOGAR

1. Validar pasta do Skyrim  
2. `EnsureOfficialPackageAsync`  
3. Reparo estático (copia SKSE + plugins se faltarem)  
4. Confirmar `skse64_loader.exe` + `skse64_1_6_1170.dll`  
5. GameTicket  
6. Regenerar `skymp5-client-settings.txt` (dinâmico)  
7. `auth-data-no-load.js`  
8. Revalidar dinâmicos  
9. Iniciar `skse64_loader.exe`

SKSE 2.2.6 (Steam / 1.6.1170) entra no pacote oficial (`skse64_loader.exe`, `skse64_1_6_1170.dll`).

Address Library (complementar ao SKSE) também entra em `Data/SKSE/Plugins/versionlib-*.bin` (inclui `versionlib-1-6-1170-0.bin` e `versionlib-1-6-1170-0-1.bin`).

### Reparo estático

Arquivos imutáveis: hash/tamanho obrigatórios.  
Conflito / foreign / corrompido → quarentena em  
`%LocalAppData%\CrowsRP\ClientProfile\quarantine\<ts>\`  
→ copiar oficial → validar. Sem “Ignorar”.

### Dinâmicos

`skymp5-client-settings.txt` (`type: dynamic`): sem hash fixo; sempre regenerado.

## Pipeline de empacotamento

```text
staging (conjunto a distribuir)
  → artifacts/client-package/content
  → manifest.json gerado DO DISCO
  → Validate-OfficialClientPackage.ps1
  → crows-rp-client-<ver>.zip
  → runtime/update-feed/client/
```

Scripts:

- `scripts/Publish-ClientOfficialPackage.ps1`
- `scripts/Validate-OfficialClientPackage.ps1`

**Nunca** gerar manifesto a partir de `build/dist` isolado.

## DeveloperMode

`AppConfig.DeveloperMode` (default `true` em DEBUG, `false` em Release).

Com DeveloperMode: `SkyMpClientPath` e `runtime/client-staging` relativos são aceitos.
