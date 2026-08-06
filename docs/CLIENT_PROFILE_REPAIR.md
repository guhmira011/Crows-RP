# Preparação obrigatória do cliente Crows RP

Documentação canônica atualizada: [LAUNCHER_SELF_HEALING.md](LAUNCHER_SELF_HEALING.md).

Ao clicar em **JOGAR**, o launcher:

1. Garante o pacote oficial (`EnsureOfficialPackageAsync` — download se necessário)
2. Emite GameTicket
3. Regenera settings dinâmicos
4. Escreve auth-data
5. Repara arquivos estáticos (quarentena + cópia)
6. Valida e inicia SKSE

Não há opção de ignorar.

## Pacote oficial

Única fonte em produção:

`%LocalAppData%\CrowsRP\ClientProfile\official\current`

Publicar pacote:

```powershell
.\scripts\Publish-ClientOfficialPackage.ps1 -Version 1.0.0 -AlsoSyncLocalAppData
```

Feed: `http://152.243.189.244:8090/client/`

## Manifesto

Gerado **somente** a partir dos arquivos do pacote distribuído (nunca de `build/dist` isolado).
Entradas `type: dynamic` (settings) não usam hash/tamanho fixos.
