# Party / Grupo — Crows RP

Sistema de grupo **server-authoritative**. O cliente só envia intenções
(`invite`, `accept`, `decline`, `leave`, `kick`, `promote`, `disband`) e
renderiza o snapshot. Identidade canônica: `character_id` (UUIDv7 persistente).
`actorId` / `userId` do SkyMP são resolvidos em runtime e **não** são a PK da Party.

```
           PARTY SERVICE
          /      |       \
         /       |        \
 Invite/UI      XP       Combat
    |            |          |
 Trade UX    XP Service   Damage Guard
                 |          |
                 v          v
              Players    FF Block
```

## Architecture

- **PostgreSQL**: `parties`, `party_members`, `party_invites` (Alembic `0015_party_system`).
- **Redis**: cache quente `party:member:{characterId}` → `partyId`,
  `party:id:{partyId}` (membros), `party:cell:{characterId}` (CELL normalizada),
  presença já existente `presence:character:{id}`.
- **Backend**: `PartyService` (`app/services/party.py`).
- **Gamemode**: `integration/crows-party/attach-crows-party.js` (mesmo padrão do Trade).
- **UI**: painel Crows (`PartyPanel`) + modal de convite no layout do Trade.

A Party só é criada no **accept** do primeiro convite (evita grupos vazios).
Se o convite já parte de um líder com grupo, o convidado entra nesse grupo.

## Database model

```text
parties
  id, leader_character_id, status (ACTIVE|DISBANDED),
  created_at, updated_at, disbanded_at

party_members
  id, party_id, character_id UNIQUE, role (LEADER|MEMBER), joined_at

party_invites
  id, party_id NULLABLE, inviter_character_id, invited_character_id,
  status (PENDING|ACCEPTED|DECLINED|EXPIRED|CANCELLED),
  created_at, expires_at, resolved_at
```

Invariantes (DB + serviço):

- um personagem em no máximo 1 Party (`uq_party_member_character`)
- exatamente 1 líder; o líder pertence à Party
- tamanho ≤ `PARTY_MAX_MEMBERS`
- Party vazia é dissolvida
- convite PENDING único por `invited_character_id` (índice parcial Postgres)

## Invite flow

1. A seleciona B (menu Interagir, mesmo do Trade) → `party:request`.
2. Servidor valida (online, não-self, não em outra party, não cheia, sem PENDING duplicado).
3. B recebe modal Recusar / Aceitar (mesmo `CrowsWindow` compacto da troca).
4. Accept cria a Party (A = LEADER) ou adiciona B ao grupo existente.
5. Disconnect **não** remove membership. Reconnect re-sincroniza o snapshot.

TTL do convite: `PARTY_INVITE_TIMEOUT_SECONDS` (default 30).

## XP rules

Somente XP de **kill de combate** (`CombatService.report_kill` →
`ExperienceService.award_combat_xp`, `XpSource.COMBAT` / `XpSourceKind.KILL`).

Quest, admin grant e outras fontes **não** são compartilhadas.

Elegibilidade:

1. membro da mesma Party
2. online (`presence:character:{id}`)
3. mesma CELL que o evento (`PARTY_XP_REQUIRE_SAME_CELL=true`)

O killer sempre entra na lista. Divisão inteira com remainder no killer,
depois `joined_at`. Soma = XP original. Idempotency:

- solo: `COMBAT:{spawnId}:DEATH`
- share: `COMBAT:{spawnId}:DEATH:{characterId}`

Fail-safe: se o PartyService falhar no kill, XP vai **somente** ao killer
(não duplica).

`PARTY_XP_SHARE_RANGE` **não** está ativo (`PARTY_XP_SHARE_RANGE_ENABLED=false`).
A unidade de distância do SkyMP é a do `mp.get(id, "pos")` / world, mas a
primeira versão usa só CELL (`worldOrCellDesc`).

## Friendly-fire rules

Membros da mesma Party não devem causar dano uns aos outros.

Não existe hook `onHit`/`onDamage` no backend Crows nem no servidor SkyMP
deste repositório. O ponto mais cedo disponível é o cliente SkyMP
(`HitService.onHit` em `skymp5-client.js`): se o alvo **ou** o agressor
está em `InteractionService.partyActorIds`, o `OnHit` **não é enviado**.

O gamemode alimenta isso com o packet legado `PartyUpdate`
`{ members: [{ actorId }], leaderId, meId }` após cada mudança de membership
e no reconnect. Sem esse packet, o filtro de FF não arma.

Self-damage (`attacker == target`) não é bloqueado. PvP entre parties
diferentes segue a regra atual do servidor.

### Limitações conhecidas do engine

- O bloqueio depende do cliente receber `PartyUpdate` e do hit passar por
  `HitService.onHit` (melee / arma / magia / pergaminho que geram esse evento).
- DoT, veneno, explosão e efeitos que **não** disparam `onHit` no cliente
  podem não ser filtrados — não há pipeline server-side de HP para interceptar
  antes da mutação.
- Não há correção posterior de HP (não curamos o dano depois).

Fail-safe FF: membership vem do Postgres; o packet `PartyUpdate` é reenviado
no character-ready. Cache Redis stale **não** é a fonte do filtro de hit.

## Configuration

```text
PARTY_MAX_MEMBERS=5
PARTY_INVITE_TIMEOUT_SECONDS=30
PARTY_XP_REQUIRE_SAME_CELL=true
PARTY_XP_SHARE_RANGE_ENABLED=false
```

## API

JWT (dono do personagem):

```text
GET    /api/v1/characters/{id}/party
POST   /api/v1/characters/{id}/party/invite
POST   /api/v1/characters/{id}/party/invites/{inviteId}/accept
POST   /api/v1/characters/{id}/party/invites/{inviteId}/decline
POST   /api/v1/characters/{id}/party/leave
POST   /api/v1/characters/{id}/party/members/{targetId}/kick
POST   /api/v1/characters/{id}/party/members/{targetId}/promote
DELETE /api/v1/characters/{id}/party
```

Internas (gamemode, `X-Service-Key`):

```text
GET  /internal/v1/game/party/active?characterId=
POST /internal/v1/game/party/invite
POST /internal/v1/game/party/invites/{id}/accept|decline
POST /internal/v1/game/party/leave
POST /internal/v1/game/party/kick
POST /internal/v1/game/party/promote
POST /internal/v1/game/party/disband
POST /internal/v1/game/party/presence   { characterId, cellDesc }
GET  /internal/v1/game/party/are-members?a=&b=
```

O cliente **não** envia `partyId`, `leader`, split de XP nem `damageAllowed`.

Lookup interno barato (Redis → SQL fallback):

```text
get_party_id(character_id)
are_party_members(a, b)
get_eligible_xp_members(killer_id, cell_desc)
```

## Realtime events

Canal `crows-ui` / customPacket:

```text
party:request / party:accept / party:decline / party:leave
party:kick / party:promote / party:disband / party:get / party:toggle
party:invite     (modal no convidado)
party:update     (snapshot)
party:error
PartyUpdate      (legado SkyMP — actorIds para HitService)
```

Snapshot **não** inclui HP, magicka, stamina, coordenadas nem inventário.

## Manual test procedure

Jogadores A, B, C online.

1. **Convite:** A olha B, E → Interagir → Convidar para grupo. B vê o modal,
   Aceitar. Painel Grupo mostra A (líder) e B. Sem barras de vida.
2. **XP mesma cell:** spawnar mob com XP conhecida X. A mata.
   `xp(A)+xp(B) == X`.
3. **XP outra cell:** B muda de cell. A mata outro mob X.
   A recebe X, B recebe 0.
4. **Friendly fire:** A ataca B — HP de B não muda (hit não é enviado).
   B sai do grupo. A ataca B — PvP normal do servidor.
5. **Disconnect:** B desconecta e reconecta — continua no grupo, status online.

Tecla **P** abre/fecha o painel Grupo (Crows UI). Esc fecha.
