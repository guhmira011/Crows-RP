# Sistema de punições

## Tipos

`WARNING`, `MUTE`, `KICK`, `TEMP_SUSPENSION`, `SOFT_BAN`, `PERMANENT_BAN`

## Estados

`ACTIVE`, `EXPIRED`, `REVOKED`

## Soft ban

- Impede GameTicket (issue + consume).
- Revoga tickets pending e presença Redis; solicita kick SkyMP.
- Preserva conta/personagens/economia.
- Login no launcher permitido (`SOFT_BAN_BLOCKS_LAUNCHER=false`).

## Ban permanente

- Impede GameTicket; por padrão bloqueia login launcher.
- Exige `punishments.permanent_ban` + elevation.
- Não exclui dados.

Estado bloqueante = punições ACTIVE não expiradas (não apenas `account.status`).
