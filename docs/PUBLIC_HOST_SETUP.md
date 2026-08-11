# Configurar IP/DNS público (host do servidor)

Guia rápido para subir o Crows-RP no **seu** IP público e deixar amigos conectarem.

## 1) No PC/servidor que hospeda o jogo

```powershell
cd C:\Projeto-SKYRP   # ou o path do clone
.\scripts\Set-PublicHost.ps1 -PublicHost SEU_IP_PUBLICO
```

Isso grava:

| Arquivo | Uso |
|---------|-----|
| `.env` → `GAME_SERVER_ADDRESS` | Backend Docker anuncia o IP do ticket |
| `SkyrimRPLauncher/public-host.settings.json` | Launcher (API, feed, jogo) |

Opcional: `-GameServerId skyrp-local-1` (deve bater com `masterKey` do `server-settings.json`).

## 2) Subir o stack

```powershell
.\scripts\Start-DockerStack.ps1
# ou:
docker compose --profile full up -d
```

Portas no host / firewall / roteador:

- `8080/tcp` — API / master
- `8090/tcp` — feed do cliente + mods
- `4000/udp` — SkyMP jogo
- `4001/tcp` — UI SkyMP

## 3) Launcher

1. Copie `SkyrimRPLauncher/public-host.settings.example.json` → `public-host.settings.json`
2. Rode `Set-PublicHost.ps1` (já gera o JSON) **ou** edite o IP no JSON
3. Ao publicar/instalar o launcher, o arquivo `public-host.settings.json` deve ficar **ao lado do .exe**

Sem JSON válido, o launcher cai em `127.0.0.1` (só local).

## 4) Conferir

```powershell
curl http://SEU_IP_PUBLICO:8080/health
curl http://SEU_IP_PUBLICO:8090/client/package.json
```

No jogo, o ticket deve apontar `server-ip` = seu IP público (não `127.0.0.1`).

## 5) Produção Linux

Edite `/opt/crows-rp/secrets/env.production`:

```dotenv
GAME_SERVER_PUBLIC_HOST=SEU_IP_OU_DOMINIO
GAME_SERVER_ID=crows-rp-1
```

Veja também `deploy/env.production.example`.
