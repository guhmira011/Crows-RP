# Crows RP

Monorepo privado: launcher, backend e integração SkyMP.

**Não entram neste Git:** código/artefatos do SkyMP, pasta Data do Skyrim, ESMs, secrets, runtime, logs, bancos nem backups.

Repositório: https://github.com/LucasMagnoSP/Crows-RP.git

---

## Tutorial de deploy (servidor Linux dedicado)

### O que sobe no servidor

| Serviço | Porta pública |
|---------|----------------|
| Backend (API) | `8080/tcp` |
| SkyMP (jogo) | `4000/udp`, `4001/tcp` |
| Feed Velopack (opcional) | `8090/tcp` |
| PostgreSQL / Redis | **só rede Docker** (não publicar) |

Layout no host: `/opt/crows-rp/` — ver [docs/PRODUCTION_DIRECTORY_LAYOUT.md](docs/PRODUCTION_DIRECTORY_LAYOUT.md).

### Pré-requisitos no dedicado

1. Linux x86_64 (Ubuntu/Debian recomendado)
2. Docker Engine + plugin Compose
3. Git, curl, python3, openssl, rsync
4. Pasta **Data** do Skyrim SE (ESMs) copiada **manualmente** para o servidor
5. Acesso ao repositório privado (`gh auth` ou deploy key)

### Passo 1 — Clone

```bash
sudo mkdir -p /opt/crows-rp
sudo git clone https://github.com/LucasMagnoSP/Crows-RP.git /opt/crows-rp/bootstrap-src
cd /opt/crows-rp/bootstrap-src
```

(Ou clone em qualquer pasta e rode o bootstrap a partir dela.)

### Passo 2 — Copiar Skyrim Data (manual)

Os ESMs **não** são baixados pelo script. Copie para:

```text
/opt/crows-rp/proprietary/skyrim-data/
```

Arquivos exigidos (extraídos de `docker/skymp-server/server-settings.production.json`):

- `Skyrim.esm`
- `Update.esm`
- `Dawnguard.esm`
- `HearthFires.esm`
- `Dragonborn.esm`

Se a pasta ainda não existir, o bootstrap cria a árvore; aí você copia os ESMs e **reexecuta** o bootstrap.

Validação isolada:

```bash
./scripts/validate-skyrim-data.sh /opt/crows-rp/proprietary/skyrim-data
```

### Passo 3 — Primeiro provisionamento

```bash
chmod +x scripts/*.sh scripts/lib/*.sh
sudo ./scripts/bootstrap-production.sh
```

O bootstrap (idempotente):

1. Cria `/opt/crows-rp` e o usuário de serviço
2. Gera secrets em `/opt/crows-rp/secrets/` (não sobrescreve os existentes)
3. Valida Skyrim Data
4. Clona/compila SkyMP do **upstream oficial** no commit de `deploy/versions.env` (cache local)
5. Builda imagens, sobe o stack e roda health checks

Guia curto de IP público (Windows/Docker/amigo): [docs/PUBLIC_HOST_SETUP.md](docs/PUBLIC_HOST_SETUP.md)

### Passo 4 — Ajustar rede pública

Edite (não imprime secrets no terminal):

```bash
sudo nano /opt/crows-rp/secrets/env.production
```

Defina pelo menos:

```dotenv
GAME_SERVER_PUBLIC_HOST=SEU_IP_OU_DOMINIO
GAME_SERVER_ID=crows-rp-1
SKYRIM_DATA_PATH=/opt/crows-rp/proprietary/skyrim-data
```

Suba de novo se mudou host/portas:

```bash
sudo ./scripts/deploy-production.sh --ref main
```

### Passo 5 — Firewall

```bash
sudo ./scripts/configure-firewall.sh --i-understand
# opcional feed do launcher:
sudo ./scripts/configure-firewall.sh --i-understand --enable-update-feed
```

Abre SSH + `8080/tcp` + `4000/udp` + `4001/tcp` (+ `8090` se pedido). **Não** abre Postgres/Redis.

### Passo 6 — Health check

```bash
sudo ./scripts/health-check-production.sh
curl -fsS http://127.0.0.1:8080/health
curl -fsS http://127.0.0.1:8080/ready
```

### Deploys seguintes (manual)

No servidor atual (stack live em `/home/crowsrp/Desktop/Crows-RP`):

```bash
sudo /home/crowsrp/deploy.sh
# equivalente:
sudo /home/crowsrp/Desktop/Crows-RP/scripts/deploy-live.sh --ref origin/main
```

Isso faz: `git pull` → prepare SkyMP (startPoints + gamemode) → build backend → `compose up` → health check.

Envs de produção ficam em `/opt/crows-rp/secrets/env.production` (ver `/home/crowsrp/ENVS.txt`).

Fluxo alternativo com releases em `/opt/crows-rp/releases`:

```bash
cd /opt/crows-rp/current   # ou o clone
sudo ./scripts/deploy-production.sh --ref main
sudo ./scripts/deploy-production.sh --ref production-v1.0.0
sudo ./scripts/deploy-production.sh --ref main --dry-run
sudo ./scripts/deploy-production.sh --ref main --force-skymp-build
```

### Deploy automático (GitHub Actions)

1. Instale o runner self-hosted — [docs/SELF_HOSTED_RUNNER_SETUP.md](docs/SELF_HOSTED_RUNNER_SETUP.md)
2. Labels: `self-hosted`, `linux`, `x64`, `crows-production`
3. Crie o Environment `production` (aprovação manual recomendada)
4. Dispare o workflow **Deploy production** (`workflow_dispatch`) ou publique a tag `production-v*`

### Rollback

```bash
sudo ./scripts/rollback-production.sh --list
sudo ./scripts/rollback-production.sh
```

Não reverte migrations do banco automaticamente — ver [docs/PRODUCTION_ROLLBACK.md](docs/PRODUCTION_ROLLBACK.md).

### SkyMP (commit fixado)

Arquivo no repo: `deploy/versions.env`

```dotenv
SKYMP_REPOSITORY=https://github.com/skyrim-multiplayer/skymp.git
SKYMP_COMMIT=2d1ead30a7f1a40b5e0b90cc6f0a0a62dbeeb418
SKYMP_BUILD_VERSION=1
```

Alterar `SKYMP_COMMIT` ou `SKYMP_BUILD_VERSION` força novo artefato. Cache em `/opt/crows-rp/artifacts/skymp/<commit>/`.

### Docs de produção

| Doc | Conteúdo |
|-----|----------|
| [PRODUCTION_DEPLOY.md](docs/PRODUCTION_DEPLOY.md) | Visão geral |
| [PRODUCTION_DIRECTORY_LAYOUT.md](docs/PRODUCTION_DIRECTORY_LAYOUT.md) | Pastas no host |
| [PRODUCTION_SECRETS.md](docs/PRODUCTION_SECRETS.md) | Secrets / `*_FILE` |
| [SKYMP_LINUX_BUILD.md](docs/SKYMP_LINUX_BUILD.md) | Build/cache SkyMP |
| [SELF_HOSTED_RUNNER_SETUP.md](docs/SELF_HOSTED_RUNNER_SETUP.md) | Runner Actions |
| [PRODUCTION_ROLLBACK.md](docs/PRODUCTION_ROLLBACK.md) | Rollback |
| [PRODUCTION_OPERATIONS.md](docs/PRODUCTION_OPERATIONS.md) | Dia a dia |

---

## Launcher — instalação e atualização automática

O launcher usa **Velopack 1.2.0**. O usuário instala o Setup uma vez e recebe updates pelo feed.

Ao clicar em **JOGAR**, o cliente Crows RP é validado/reparado automaticamente (SHA-256) — sem opção de ignorar.  
Em seguida o **Mod Sync** baixa/valida/instala a modlist oficial do CDN (`:8090/mods/`) antes do GameTicket/SKSE.  
Ver [docs/CLIENT_PROFILE_REPAIR.md](docs/CLIENT_PROFILE_REPAIR.md) e [docs/MOD_SYNC_ARCHITECTURE.md](docs/MOD_SYNC_ARCHITECTURE.md).

Pacote oficial local:

```powershell
.\scripts\Sync-ClientOfficialPackage.ps1
```

Publicar mods (separado do Velopack e do pacote de cliente):

```powershell
.\scripts\mods\Build-ModPackage.ps1 ... -RedistributionAllowed
.\scripts\mods\Publish-ModPackage.ps1 ...
.\scripts\mods\Generate-Modlist.ps1 -Channel beta
```

Pipeline do launcher é **separado** do deploy do servidor de jogo.

Feed de exemplo (homologação): `http://152.243.189.244:8090`  
Modlist: `http://152.243.189.244:8090/mods/channels/<channel>/modlist.json`

### Canais

- `stable` — público
- `beta` — testadores
- `development` — desenvolvimento

(Canais do launcher e da modlist são independentes; `ModlistChannel` em `config.json`.)

### Nova versão (máquina Windows de build)

```powershell
.\scripts\Publish-Launcher.ps1 -Version 0.1.1
.\scripts\Pack-Launcher.ps1 -Version 0.1.1 -Channel stable
```

Publique os artefatos no feed (GitHub Releases / R2 / `/opt/crows-rp/update-feed` na 8090).

### Testar update local (0.1.0 → 0.1.1)

```powershell
.\scripts\Test-LauncherUpdate.ps1 -Channel beta
```

Documentação do launcher:

- [docs/LAUNCHER_UPDATE_ARCHITECTURE.md](docs/LAUNCHER_UPDATE_ARCHITECTURE.md)
- [docs/LAUNCHER_RELEASE_PROCESS.md](docs/LAUNCHER_RELEASE_PROCESS.md)
- [docs/LAUNCHER_LOCAL_UPDATE_TEST.md](docs/LAUNCHER_LOCAL_UPDATE_TEST.md)
- [docs/CODE_SIGNING_PLAN.md](docs/CODE_SIGNING_PLAN.md)
- [docs/ADMIN_LAUNCHER_UI.md](docs/ADMIN_LAUNCHER_UI.md) — área Administração (RBAC)
- [docs/MOD_SYNC_ARCHITECTURE.md](docs/MOD_SYNC_ARCHITECTURE.md)
- [docs/MOD_MANIFEST_FORMAT.md](docs/MOD_MANIFEST_FORMAT.md)
- [docs/MOD_PACKAGE_FORMAT.md](docs/MOD_PACKAGE_FORMAT.md)
- [docs/MOD_RELEASE_PROCESS.md](docs/MOD_RELEASE_PROCESS.md)
- [docs/MOD_DISTRIBUTION_POLICY.md](docs/MOD_DISTRIBUTION_POLICY.md)
- [docs/MOD_SYNC_SECURITY.md](docs/MOD_SYNC_SECURITY.md)
- [docs/MOD_SYNC_LOCAL_TEST.md](docs/MOD_SYNC_LOCAL_TEST.md)
- [docs/MOD_SYNC_OPERATIONS.md](docs/MOD_SYNC_OPERATIONS.md)

### Admin / RBAC

Backend: `alembic upgrade head` → `python -m app.cli seed-rbac` → `promote-superadmin`.  
Docs: [RBAC_ARCHITECTURE.md](docs/RBAC_ARCHITECTURE.md), [ADMIN_API.md](docs/ADMIN_API.md), [FIRST_SUPERADMIN_SETUP.md](docs/FIRST_SUPERADMIN_SETUP.md).
