# SkyMP HTTP UI (porta 3000) – papel real

Fonte: `skymp5-server/ts/ui.ts`.

## Função

A porta TCP **3000** (quando o jogo está em UDP **7777**; senão `port + 1`) é o **servidor de recursos estáticos + RPC/métricas** do processo do servidor de jogo.

**Não** é:

- interface de autenticação do jogador;
- frontend obrigatório para join;
- UI Discord;
- painel administrativo completo de “lobby”.

Autenticação do jogador ocorre **dentro do cliente** (CEF/SkyrimPlatform) ou via `profileId` offline nos settings.

## Comportamento observado

Log de boot:

```text
Server resources folder is listening on 3000
```

Probe local:

| Rota | Resultado |
|------|-----------|
| `GET /` | 404 (sem index em `data/`) |
| `GET /metrics` | 401 sem `metricsAuth` |

## Rotas no código

| Rota | Uso |
|------|-----|
| `GET` estático sob `data/` | Assets do servidor (`koa-static`) |
| `POST /rpc/:rpcClassName` | RPC HTTP para gamemode (`onHttpRpcRunAttempt`) |
| `GET /metrics` | Prometheus-like; exige `metricsAuth` |
| Bloqueios | `/scripts/*`, `*.esm/esp/esl`, `*.bsa` → 403 |

Modo dev: se houver UI webpack em `localhost:1234`, faz proxy (`/ui/...`).

## Relação com PLAYER_JOINED

Nenhuma obrigatória. Join usa UDP 7777 + packets de login/spawn. HTTP 3000 é auxiliar (assets/RPC/métricas/debug).
