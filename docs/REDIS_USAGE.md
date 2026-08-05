# Uso do Redis — Especificação v2

> Parte da especificação v2. Visão geral em
> [AUTH_ARCHITECTURE_V2.md](AUTH_ARCHITECTURE_V2.md).

## Divisão de responsabilidade

| | PostgreSQL | Redis |
|--|-----------|-------|
| Papel | Persistência **definitiva** | Estado **efêmero** / tempo real |
| Perde dados ao reiniciar? | Nunca | Aceitável (tudo é reconstruível ou expira) |

O PostgreSQL **não** deve ser usado para: posição em tempo real, heartbeat, presença,
sessões online. Esses dados pertencem ao Redis.

## Responsabilidades do Redis

### 1. Rate limiting

Janelas por IP/conta em `register`, `login`, `refresh` e emissão de Game Ticket.
Contadores com TTL; tentativas falhas registradas (auditoria via evento, não via
Redis).

```text
ratelimit:login:ip:{ipHash}        contador TTL
ratelimit:login:acct:{accountId}   contador TTL
```

### 2. Sessões online / presença

Ver [PLAYER_REGISTRY.md](PLAYER_REGISTRY.md). Presença nunca vai ao PostgreSQL.

### 3. Player registry

Chaves `presence:*` com TTL renovado por heartbeat (detalhes no doc do registry).

### 4. Game Tickets ativos

Fonte de verdade do ticket **ativo** é o Redis; o PostgreSQL guarda o registro
permanente de emissão/consumo para auditoria.

```text
ticket:{sha256(ticket)} → { accountId, characterId, serverId, issuedAt }  TTL 30–60s
```

- Emissão: `SET ... EX ttl NX`.
- Consumo atômico: `GETDEL` (single command ⇒ apenas um consumidor vence).
- Após consumo: gravar `consumed_at` no registro permanente (PostgreSQL).
- Expiração: TTL remove sozinho; o registro permanente marca `expired` de forma
  preguiçosa (na próxima consulta) ou por rotina.

Detalhes do fluxo em [GAME_TICKET_FLOW.md](GAME_TICKET_FLOW.md).

### 5. Locks

Locks curtos com TTL (`SET NX PX`) para operações que exigem exclusão mútua:

```text
lock:charslots:{accountId}   criação de personagem (limite de slots)
lock:ticket:{characterId}    emissão concorrente de tickets p/ mesmo personagem
```

Lock é proteção adicional — a garantia final de consistência é sempre a transação no
PostgreSQL (ex.: constraint + `SELECT ... FOR UPDATE` no limite de slots).

### 6. Heartbeat dos servidores de jogo

```text
heartbeat:server:{serverId} → timestamp  TTL curto
```

Alimentado pelo Adapter (recebendo o heartbeat do `MasterClient` do SkyMP). Ausência
de chave = servidor offline.

### 7. Presença (contagem/consulta)

`presence:server:{serverId}` (SET) permite contagem de online por servidor sem tocar o
PostgreSQL.

### 8. Cache de contas e personagens

```text
cache:account:{accountId}     TTL curto (ex.: 60s)
cache:character:{characterId} TTL curto
```

- Estratégia: cache-aside com **invalidate on write** (evento de escrita apaga a
  chave — ver [EVENT_ARCHITECTURE.md](EVENT_ARCHITECTURE.md)).
- Nunca cachear: `password_hash`, tokens, tickets.

## Regras gerais

1. Todo dado em Redis tem TTL ou rotina de limpeza — nada vive para sempre.
2. Redis indisponível ⇒ operações de segurança fazem **fail-closed** (não emitir nem
   consumir tickets); leitura de cache degrada para PostgreSQL.
3. Nenhum segredo em claro no Redis: tickets só como hash; sem senhas; sem tokens
   completos.
4. Chaves prefixadas por área (`ratelimit:`, `presence:`, `ticket:`, `lock:`,
   `heartbeat:`, `cache:`) para observabilidade e limpeza seletiva.
