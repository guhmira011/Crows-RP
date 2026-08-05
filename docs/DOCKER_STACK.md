# Stack Docker — Skyrim RP

Sobe **tudo em Docker** exceto o **launcher** (WPF no Windows).

## Serviços

| Serviço | Porta | Descrição |
|---------|-------|-----------|
| postgres | 5432 | Banco |
| redis | 6379 | Cache / tickets / presença |
| backend | 8080 | Identity + Game API + master-compat |
| skymp-server | UDP 4000, TCP 4001 | Servidor de jogo SkyMP |

## Pré-requisitos

1. Docker Desktop em modo **Linux containers**
2. Skyrim SE instalado (ESMs montados no container)
3. Dist Windows do server já compilado (`upstream/skymp/build/dist/server`) — usado para JS
4. **`scam_native.node` Linux** (o `.node` Windows **não** funciona no container)

## Primeira vez

```powershell
# 1) Prepara pasta runtime/docker/skymp-server
.\scripts\Prepare-SkyMpDockerServer.ps1

# 2) Build Linux do addon nativo (demora 30–90+ min na 1ª vez)
.\scripts\Build-SkyMpServerLinuxDocker.ps1

# 3) Sobe o stack
.\scripts\Start-DockerStack.ps1 -Build -Detach
```

Edite `.env` (raiz) e `backend/SkyrimRP-Backend/.env`:

- `GAME_SERVER_SERVICE_KEY` (mesmo valor nos dois)
- `JWT_SECRET`
- `SKYRIM_DATA_PATH` se o Skyrim não estiver no caminho padrão

## Launcher (fora do Docker)

```powershell
dotnet run --project SkyrimRPLauncher/SkyrimRPLauncher.csproj -c Release
```

Configuração:

- `ApiBaseUrl` = `http://127.0.0.1:8080`
- Servidor de jogo = `127.0.0.1:4000`

## Por que o build Linux?

O `scam_native.node` gerado no Windows e PE (`MZ`). O container usa Linux (`ELF`).
O script `Build-SkyMpServerLinuxDocker.ps1` monta `upstream/skymp` na imagem
`skymp/skymp-vcpkg-deps:733f2d5` (mesmo padrao do CI oficial) e gera o artefato
em `runtime/docker/skymp-server/scam_native.node` (cache intermediario em
`upstream/skymp/build-linux/`).

## Infra sem SkyMP (enquanto o build Linux roda)

```powershell
docker compose --env-file .env up -d --build postgres redis backend
```

O servico `skymp-server` esta no profile `full` (ativado por `Start-DockerStack.ps1`).

## Parar

```powershell
docker compose --profile full down
```

## Logs

```powershell
docker compose logs -f backend
docker compose --profile full logs -f skymp-server
```
