# Plano de Testes Locais de Autenticação — Especificação v2

> Cenários de teste para a implementação futura (Fases 1–4 do
> [ROADMAP.md](ROADMAP.md)). Nada aqui foi executado nesta etapa — é o contrato de
> verificação que a implementação deverá satisfazer.

## Ambiente local previsto

```text
docker compose: postgres + redis + backend (FastAPI)
servidor SkyMP: offlineMode=false, master=http://127.0.0.1:8080
launcher: SkyrimRPLauncher com services de auth
```

Configuração por `.env` (a partir de `.env.example`, sem segredos reais):
`DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `JWT_ISSUER`, `JWT_AUDIENCE`,
`ACCESS_TOKEN_TTL_SECONDS`, `REFRESH_TOKEN_TTL_SECONDS`, `GAME_TICKET_TTL_SECONDS`,
`GAME_SERVER_SERVICE_KEY`, `GAME_SERVER_ID`.

## Backend (pytest)

### Identity

| # | Cenário | Esperado |
|---|---------|----------|
| 1 | Criação de conta válida | 201; senha armazenada como Argon2id; auditoria `account_registered` |
| 2 | Username duplicado (case-insensitive) | erro estruturado; sem vazamento de detalhes |
| 3 | Email duplicado | idem |
| 4 | Hash de senha | `verify_password` ok; `needs_rehash` detecta parâmetros antigos; nunca truncar |
| 5 | Login válido (username e email) | par access+refresh; `last_login_at` atualizado |
| 6 | Login inválido | `INVALID_CREDENTIALS` sem indicar qual campo falhou |
| 7 | Conta desabilitada/banida | `ACCOUNT_DISABLED` / `ACCOUNT_BANNED` |
| 8 | Lock progressivo | após N falhas, `ACCOUNT_LOCKED` até `locked_until` |
| 9 | Refresh token | novo par emitido; anterior revogado (rotação) |
| 10 | Reuso de refresh revogado | Refresh Session inteira revogada + auditoria |
| 11 | Logout | sessão revogada; refresh inutilizado |
| 12 | Rate limit | login/register/refresh bloqueiam após limite; não bane conta por IP |

### Characters

| # | Cenário | Esperado |
|---|---------|----------|
| 13 | Criação de personagem | servidor gera id/estado/spawn; resposta sem `profileId` |
| 14 | Limite de personagens | 4º personagem ⇒ `CHARACTER_LIMIT_REACHED`; corrida de slots não fura o limite (transação) |
| 15 | Acessar personagem alheio | `CHARACTER_NOT_FOUND` (sem vazar existência) |
| 16 | Seleção de personagem | sessão atualizada; habilita ticket |

### Game Tickets

| # | Cenário | Esperado |
|---|---------|----------|
| 17 | Criação de ticket | 32 bytes Base64URL; Redis TTL; registro `pending` no PostgreSQL; apenas hash persistido |
| 18 | Consumo válido | `{accountId, characterId}`; `consumed_at` gravado |
| 19 | Segundo consumo | `TICKET_ALREADY_USED` |
| 20 | Ticket expirado | `TICKET_EXPIRED` |
| 21 | Serviço não autorizado | sem `X-Service-Key` correto ⇒ `SERVER_NOT_AUTHORIZED`/401 |
| 22 | Servidor errado | ticket de outro `serverId` ⇒ `SERVER_NOT_AUTHORIZED` |
| 23 | Concorrência | N consumos simultâneos do mesmo ticket ⇒ exatamente 1 sucesso |

SQLite somente em testes unitários isolados; testes de integração contra PostgreSQL
real (compose).

## Integração SkyMP (módulo `skymp-auth` + servidor local)

| # | Cenário | Esperado |
|---|---------|----------|
| 24 | Conexão sem ticket | sem `spawnAllowed`; cliente não spawna |
| 25 | Ticket inválido | 404 master-compat ⇒ `loginFailedSessionNotFound` |
| 26 | Ticket expirado | idem |
| 27 | Ticket válido | spawn com `profileId` vindo do mapeamento do backend |
| 28 | `profileId` adulterado pelo cliente | valor ignorado; identidade vem do ticket |
| 29 | Personagem de outra conta | consumo falha; sem spawn |
| 30 | Disconnect | entrada removida do Player Registry; evento `PlayerDisconnected` |
| 31 | API indisponível | fail-closed: login negado; sem spawn |
| 32 | Timeout da API | idem, dentro do timeout curto configurado |
| 33 | Sessão duplicada | segunda conexão do mesmo personagem ⇒ kick da anterior |

## Launcher

| # | Cenário | Esperado |
|---|---------|----------|
| 34 | Login | access em memória; refresh via DPAPI (se "Lembrar de mim") |
| 35 | Erro de autenticação | mensagem genérica; sem detalhes de campo |
| 36 | Armazenamento seguro | refresh nunca em `config.json`/texto puro; access não persiste |
| 37 | Seleção de personagem | lista sem `profileId`; select habilita JOGAR |
| 38 | Ticket recebido | gravado no canal one-shot; nunca em argv/log |
| 39 | Ticket removido após uso | arquivo apagado após leitura/início do jogo |
| 40 | Logout | access limpo; refresh removido; ticket não usado destruído |
| 41 | "Lembrar de mim" desativado | refresh não persiste entre execuções |

## Fluxo ponta a ponta (marco das Fases 1–4)

```text
1. Criar conta pela API
2. Login no launcher
3. Criar personagem
4. Selecionar personagem
5. Emitir Game Ticket
6. Iniciar cliente SkyMP
7. Servidor consome o ticket (master-compat)
8. userId associado ao characterId correto
9. profileId definido pelo servidor (mapeamento)
10. Cliente sem ticket rejeitado
```

Com `correlationId` visível de ponta a ponta nos logs
(Launcher → API → Adapter → eventos).
