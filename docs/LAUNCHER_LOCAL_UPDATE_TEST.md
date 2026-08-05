# Teste local de atualização (0.1.0 → 0.1.1)

## Pré-requisitos

- .NET 8 SDK
- `vpk` 1.2.0 (`dotnet tool install -g vpk --version 1.2.0`)
- Porta **8090** liberada no firewall (feed público)

## Passos

```powershell
.\scripts\Test-LauncherUpdate.ps1 -Channel beta -FromVersion 0.1.0 -ToVersion 0.1.1
```

1. O script gera pacotes e sobe HTTP em `0.0.0.0:8090`.
2. Instale o **Setup** de `0.1.0` em `artifacts/launcher/releases/beta/`.
3. Em `%AppData%\SkyrimRP\Launcher\config.json` garanta:
   - `"UpdateChannel": "beta"`
   - `"UpdateSource": "http://152.243.189.244:8090"`
4. Abra o launcher instalado (não o `dotnet run`).
5. Deve detectar `0.1.1`, baixar e reiniciar.

## Notas

- `dotnet run` / Visual Studio **não** é instalação Velopack (`NotInstalled`) — updates reais só no Setup.
- Config e login em AppData devem permanecer após o update.
