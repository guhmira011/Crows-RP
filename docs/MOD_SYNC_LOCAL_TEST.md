# Teste local do Mod Sync

## Pré-requisitos

1. Feed em `runtime/update-feed/mods/` (canais já com `modlist.json` vazios).
2. Servir o feed: mapear `/mods/` → essa pasta na porta `8090` (mesmo host do update).
3. Launcher apontando para `ProductionEndpoints.ModlistFeed` (ou override de host em dev se necessário).

## Cenário 1 — instalação limpa

1. Skyrim limpo (sem mods Crows).
2. Abrir launcher → login → personagem → **JOGAR**.
3. Esperado: baixa modlist → baixa ZIPs → valida → instala → `plugins.txt` → SKSE.

## Cenário 2 — atualização 0.1.0 → 0.1.1

1. Publicar só o mod alterado.
2. JOGAR novamente.
3. Esperado: apenas o pacote com SHA diferente é baixado; cache reutilizado para os demais.

## Cenário 3 — reparo

1. Corromper um arquivo gerenciado em `Data/`.
2. **REPARAR** no painel MODS (ou JOGAR).
3. Esperado: reextrai do cache se o ZIP estiver válido; não redownload completo se hash do pacote ok.

## Painel MODS

Botões: VERIFICAR, REPARAR, ABRIR LOGS (`%LocalAppData%\CrowsRP\Mods\logs`).

## Testes automatizados

```powershell
dotnet test .\SkyrimRPLauncher.Tests\SkyrimRPLauncher.Tests.csproj --filter "FullyQualifiedName~ModSync"
```
