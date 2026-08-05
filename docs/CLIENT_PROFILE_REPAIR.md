# Preparação obrigatória do cliente Crows RP

Ao clicar em **JOGAR**, o launcher valida e repara automaticamente todos os arquivos gerenciados pelo Crows RP. Não há opção de ignorar.

## Fluxo

1. Resolver pacote oficial (`manifest.json` + arquivos)
2. Validar pacote oficial (SHA-256 / tamanho)
3. Comparar com a instalação do Skyrim
4. Backup de conflitos → `%LocalAppData%\CrowsRP\ClientProfile\backup\<timestamp>\`
5. Substituir pelos oficiais
6. Validar novamente (obrigatórios)
7. Emitir **nova** sessão/ticket
8. Escrever auth-data / settings
9. Iniciar Skyrim

## Pacote oficial

Ordem de resolução:

1. `%LocalAppData%\CrowsRP\ClientProfile\official\current`
2. `AppConfig.SkyMpClientPath` (pasta com `manifest.json`)
3. `runtime/client-staging` (desenvolvimento)

Sincronizar staging → LocalAppData:

```powershell
.\scripts\Sync-ClientOfficialPackage.ps1
```

Os blobs (~377 MB) **não** entram no Git (`runtime/` ignorado).

## Manifesto

Cada entrada: `relativeDestination`, `sha256`, `size`, `version`, `required`, `purpose`.

Validação por hash, não só por nome.

## Logs

Arquivos reparados, backups, hashes antigos/novos, duração e resultado — sem tokens/tickets.
