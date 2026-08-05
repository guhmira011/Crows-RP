# Operações de produção

## Health

```bash
sudo ./scripts/health-check-production.sh
curl -fsS http://127.0.0.1:8080/health
curl -fsS http://127.0.0.1:8080/ready
```

UDP do SkyMP: verifique com `ss -uln` (não teste UDP como TCP).

## Logs

```bash
docker compose --env-file /opt/crows-rp/secrets/env.production \
  -f /opt/crows-rp/current/compose.yml \
  -f /opt/crows-rp/current/compose.production.yml \
  --profile full logs -f backend skymp-server
```

## Firewall

```bash
sudo ./scripts/configure-firewall.sh --i-understand
sudo ./scripts/configure-firewall.sh --i-understand --enable-update-feed
```

Abre: SSH, 8080/tcp, 4000/udp, 4001/tcp (+8090 opcional).  
Não abre Postgres/Redis.

## Backups

Criados automaticamente no deploy (exceto `--skip-backup`):

```text
/opt/crows-rp/persistent/backups/<timestamp>/
  postgres.sql.gz
  env.production
  previous-commit.txt
```

Retenção: `BACKUP_RETENTION_DAYS` em `env.production`.

## Atualizar commit SkyMP

1. Edite `deploy/versions.env` (`SKYMP_COMMIT` e/ou `SKYMP_BUILD_VERSION`).
2. Commit/tag no Crows-RP.
3. Deploy (rebuild só se cache miss ou `--force-skymp-build`).

## Critérios de “produção OK”

Ver checklist em [PRODUCTION_DEPLOY.md](PRODUCTION_DEPLOY.md) e o relatório impresso por bootstrap/deploy.
