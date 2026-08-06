# Roadmap — Skyrim RP (v2)

> Parte da especificação v2 ([AUTH_ARCHITECTURE_V2.md](AUTH_ARCHITECTURE_V2.md)).
>
> **Status (2026-08-05):** Fases **1–4 implementadas** (backend Identity/Characters/GameTicket,
> Adapter master-compat, módulo `integration/skymp-auth`, launcher com auth/DPAPI).
> Fases 5–10 permanecem futuras.

## Visão geral

```text
Fase 1   Identity
Fase 2   Characters
Fase 3   SkyMP Adapter
Fase 4   Launcher Auth
Fase 5   Economia
Fase 6   Inventário
Fase 7   Profissões
Fase 8   Anti Cheat
Fase 9   Administração
Fase 10  Escalabilidade
```

O marco técnico herdado do plano v1 (conta → ticket → spawn autenticado → rejeitar
sem ticket) corresponde à conclusão das **Fases 1–4**.

## Fase 1 — Identity

Escopo: backend FastAPI (scaffold + Docker Compose com postgres/redis), migrations
Alembic iniciais (`accounts`, `refresh_sessions`, `audit_logs`), PasswordService
(Argon2id), Identity API (`register/login/refresh/logout/me`), rate limiting, eventos
básicos e auditoria.

Critérios: testes 1–12 de [LOCAL_AUTH_TEST.md](LOCAL_AUTH_TEST.md) verdes; senha só
Argon2id; refresh com rotação; `/health` e `/ready` operacionais; nenhuma rota expõe
`password_hash`.

## Fase 2 — Characters

Escopo: Game Domain mínimo — `characters` (+ satélites lógicos conforme
[DATABASE_SCHEMA.md](DATABASE_SCHEMA.md)), Character API completa, limite de slots
transacional, seleção de personagem, eventos `CharacterSelected`.

Critérios: testes 13–16 verdes; nenhuma resposta contém `profileId`; personagem de
outra conta inacessível.

## Fase 3 — SkyMP Adapter

Escopo: Game Ticket Service (32B Base64URL, hash-only, Redis TTL + registro PG),
Internal API (consume/allocate/profiles), endpoints master-compat (sessions GET +
heartbeat POST), módulo `integration/skymp-auth` (gamemode: onLoginAttempt, registry,
disconnect, kick), Player Registry em Redis, configuração runtime do servidor
(`offlineMode: false`, `master` local) e canal one-shot do ticket; helper de cliente
para `authAttempt` automático.

Critérios: testes 17–33 verdes; cliente sem ticket não spawna; `profileId` do cliente
ignorado; consumo atômico comprovado sob concorrência; upstream intacto.

## Fase 4 — Launcher Auth

Escopo: `AuthenticationService`, `CharacterService`, `GameTicketService`,
`SecureTokenStorageService` (DPAPI); telas Login/Cadastro/Personagens; fluxo JOGAR
com ticket one-shot; "Lembrar de mim"; limpeza no logout/fechamento.

Critérios: testes 34–41 verdes; fluxo ponta a ponta 1–10 de
[LOCAL_AUTH_TEST.md](LOCAL_AUTH_TEST.md) demonstrado localmente.

## Fase 5 — Economia

Escopo: Economy Service, saldo autoritativo, eventos `MoneyChanged`, primeiras
transações RP. Sem pagamentos reais.

## Fase 6 — Inventário

Escopo: `CharacterInventory` persistente, Inventory Service, sincronização com o
engine via Adapter, eventos `InventoryChanged`, `InventoryValidator` plugado.

## Fase 7 — Profissões

Escopo: Jobs Service, eventos `JobStarted`/`JobFinished`, progressão vinculada a
`CharacterStats`.

## Fase 8 — Anti Cheat

Escopo: ativar `MovementValidator`, `PacketValidator`, `CombatValidator`,
`InventoryValidator`, `PermissionValidator` (hoje especificados com default `ALLOW`),
telemetria de violações e política de sanção.

## Fase 9 — Administração

**Entregue (RBAC admin):** Admin API `/api/v1/admin/*`, roles/permissions granulares,
punições (soft/permanent), elevation Redis, auditoria `admin_actions`, kick SkyMP,
CLI `promote-superadmin`, painel Administração no launcher. Ver
[RBAC_ARCHITECTURE.md](RBAC_ARCHITECTURE.md).

Ainda fora desta entrega: MFA completo, verificação de email, recuperação de senha,
`roles.manage_superadmin`, economia/inventário adjust.

## Fase 10 — Escalabilidade

Escopo: broker de eventos externo (se necessário), múltiplos servidores de jogo
(`serverId` já previsto em tickets/registry/heartbeat), separação física das APIs
lógicas, observabilidade completa, hospedagem pública (resolvendo o NAT documentado
nos relatórios de rede).

## Regras transversais (valem para todas as fases)

1. Upstream `upstream/skymp/` nunca é modificado.
2. Nenhuma fase declara conclusão "porque a API responde" — os critérios de teste do
   [LOCAL_AUTH_TEST.md](LOCAL_AUTH_TEST.md) (e sucessores) são o gate.
3. Segredos nunca em cliente, settings, logs ou repositório.
4. Novos conceitos de engine ficam contidos no Adapter.
