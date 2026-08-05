# Rollback de produção

```bash
sudo ./scripts/rollback-production.sh --list
sudo ./scripts/rollback-production.sh          # penúltima release
sudo ./scripts/rollback-production.sh --to <nome-da-release>
```

## Comportamento

1. Lista releases em `/opt/crows-rp/releases/`.
2. Restaura containers da release escolhida.
3. Revalida cache SkyMP + Skyrim Data.
4. Health checks.
5. Atualiza symlink `current`.

## Banco de dados

**Não** há rollback automático de migrations.

Se o schema novo for incompatível com o código antigo:

1. Avalie backup em `/opt/crows-rp/persistent/backups/<timestamp>/postgres.sql.gz`.
2. Restauração SQL é **manual** e arriscada — planeje ahead.
3. Prefira migrations retrocompatíveis.
