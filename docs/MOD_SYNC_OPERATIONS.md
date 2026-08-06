# Operações do Mod Sync

## Feed CDN

```
mods/channels/{stable|beta|development}/modlist.json
mods/manifests/<mod-id>/<version>/manifest.json
mods/packages/<mod-id>/<version>/package.zip
mods/files/<sha256>   # reservado
```

Publicação local: `runtime/update-feed/mods/` → sync para `/opt/crows-rp/update-feed/mods` (ou equivalente).

## Estado do jogador

| Arquivo | Uso |
|---------|-----|
| `state/installed-mods.json` | Versões instaladas (não confiar só nele) |
| `state/active-transaction.json` | Transação em andamento |
| `quarantine/<ts>/` | Conflitos / forbidden / obsoletos |
| `backups/<tx>/` | Rollback |
| `packages/<id>/<ver>/<sha>.zip` | Cache |

## Incidentes

- **Transação incompleta:** launcher faz rollback e exige novo sync antes do SKSE.
- **Hash inválido:** pacote rejeitado; ZIP temp removido.
- **Disco cheio:** download aborta com erro claro.
- **Mod obrigatório:** não há bypass na UI.

## Banda (estimativa)

Depende do tamanho da modlist. Exemplo: 8 mods × 50 MB ≈ 400 MB no first-run; updates só dos pacotes com SHA alterado.

## Retenção de cache

Pacotes em `packages/` podem ser limpos manualmente; retenção automática configurável pode ser adicionada depois.
