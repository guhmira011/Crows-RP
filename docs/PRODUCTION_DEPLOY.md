# Deploy de produção — Crows RP

Repositório (somente código nosso): https://github.com/LucasMagnoSP/Crows-RP.git

**Não** versionamos: SkyMP source/artefatos, Skyrim Data/ESMs, secrets, runtime, logs, bancos, backups.

## Fluxos

### 1) Primeiro provisionamento

```bash
git clone https://github.com/LucasMagnoSP/Crows-RP.git
cd Crows-RP
# Copie ESMs para /opt/crows-rp/proprietary/skyrim-data (após bootstrap criar a pasta)
# ou prepare o diretório antes e aponte SKYRIM_DATA_PATH
sudo ./scripts/bootstrap-production.sh
```

O bootstrap é idempotente: cria `/opt/crows-rp`, secrets, valida Data, compila SkyMP (cache), sobe o stack e roda health checks.

### 2) Deploy manual

```bash
sudo ./scripts/deploy-production.sh --ref main
sudo ./scripts/deploy-production.sh --ref production-v1.2.3 --dry-run
sudo ./scripts/deploy-production.sh --ref HEAD --force-skymp-build
```

### 3) Deploy automático

GitHub Actions (`deploy-production.yml`) → self-hosted runner → `deploy-production.sh`.

- Trigger: `workflow_dispatch` ou tag `production-v*`
- Environment: `production` (aprovação manual recomendada)

## Compose

```bash
docker compose \
  -f compose.yml \
  -f compose.production.yml \
  --profile full \
  up -d
```

Portas públicas: `8080/tcp`, `4000/udp`, `4001/tcp`, opcional `8090/tcp`.  
PostgreSQL e Redis **sem** bind no host.

## Versionamento SkyMP

Arquivo commitado: `deploy/versions.env`

```dotenv
SKYMP_COMMIT=2d1ead30...
SKYMP_BUILD_VERSION=1
```

Cache local: `/opt/crows-rp/artifacts/skymp/<commit>/` com `manifest.json` + SHA-256.

## Launcher (Velopack)

Independente do deploy do jogo. Opções:

1. GitHub Releases / R2  
2. `/opt/crows-rp/update-feed` + profile `update-feed` (porta 8090)

## Documentação relacionada

- [PRODUCTION_DIRECTORY_LAYOUT.md](PRODUCTION_DIRECTORY_LAYOUT.md)
- [PRODUCTION_SECRETS.md](PRODUCTION_SECRETS.md)
- [SKYMP_LINUX_BUILD.md](SKYMP_LINUX_BUILD.md)
- [SELF_HOSTED_RUNNER_SETUP.md](SELF_HOSTED_RUNNER_SETUP.md)
- [PRODUCTION_ROLLBACK.md](PRODUCTION_ROLLBACK.md)
- [PRODUCTION_OPERATIONS.md](PRODUCTION_OPERATIONS.md)
- [../deploy/change-detection.md](../deploy/change-detection.md)
