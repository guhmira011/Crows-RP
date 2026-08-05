# Game Domain — Especificação v2

> Parte da especificação v2. Visão geral em
> [AUTH_ARCHITECTURE_V2.md](AUTH_ARCHITECTURE_V2.md).

## Responsabilidade

O Game Domain é responsável **somente** por:

- Characters (personagens)
- Position (posição persistida)
- Appearance (aparência)
- Inventory (futuro — Fase 6)
- Economy (futuro — Fase 5)
- Houses (futuro)
- Jobs / profissões (futuro — Fase 7)
- Skills / progressão
- Vehicles (futuro)

## O que o Game Domain NÃO conhece

- Hash de senha, refresh token, segredo JWT, MFA
- `profileId`, `userId` de engine, `actorId`, hooks do SkyMP, `gameData`
- Contrato master do SkyMP

O Game Domain identifica jogadores apenas por `accountId` e personagens por
`characterId` (ambos UUIDv7). Toda tradução para o mundo SkyMP acontece no
[SkyMP Adapter](SKYMP_ADAPTER.md).

## Modelo lógico do personagem

Em vez de um `Character` monolítico, o modelo se divide conceitualmente. Isto define a
**arquitetura lógica**; o particionamento físico em tabelas será decidido na
implementação (ver [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md)).

```mermaid
flowchart TD
  ch[Character - identidade]
  ap[CharacterAppearance]
  po[CharacterPosition]
  st[CharacterState]
  sts[CharacterStats]
  inv[CharacterInventory - futuro]

  ch --> ap
  ch --> po
  ch --> st
  ch --> sts
  ch --> inv
```

### Character (identidade)

```text
id             UUIDv7
account_id     UUIDv7 (dono)
slot_number    1..3 (limite inicial configurável)
name           único conforme regra configurável
status         active | dead | archived | banned
created_at
updated_at
last_played_at
```

### CharacterAppearance

```text
race, sex, appearance_data (validada — nunca aceita cegamente do cliente)
```

### CharacterPosition

```text
last_world_or_cell
last_position_x/y/z
last_angle_x/y/z
```

Somente a **última posição persistida** (save). Posição em tempo real vive no Redis
([PLAYER_REGISTRY.md](PLAYER_REGISTRY.md)) e no engine, nunca no PostgreSQL.

### CharacterState

```text
estado de jogo durável: vivo/morto, condições persistentes, flags de quest RP
```

### CharacterStats

```text
nível, experiência, skills — sempre decididos pelo servidor
```

### CharacterInventory (futuro)

Reservado para a Fase 6; nenhuma decisão de schema nesta etapa.

## Regras de negócio

- Personagem pertence a exatamente uma conta.
- Limite inicial: 3 personagens por conta (verificação transacional + lock — ver
  [REDIS_USAGE.md](REDIS_USAGE.md)).
- Nome único conforme regra configurável.
- Cliente **nunca** envia `accountId`, `characterId` de outra conta, `profileId`,
  dinheiro, nível, experiência ou qualquer campo autoritativo.
- O servidor gera: `characterId`, estado inicial, spawn inicial configurado, status.
- `skymp_profile_id` **não** é atributo de negócio do personagem na v2: o vínculo
  personagem↔engine é registro interno do Adapter (ver
  [SKYMP_ADAPTER.md](SKYMP_ADAPTER.md)).

## Endpoints (Character API + Game API)

```text
GET    /api/v1/characters
POST   /api/v1/characters
GET    /api/v1/characters/{character_id}
POST   /api/v1/characters/{character_id}/select
DELETE /api/v1/characters/{character_id}

POST   /api/v1/game/tickets
```

Contratos em [AUTH_API.md](AUTH_API.md); fluxo do ticket em
[GAME_TICKET_FLOW.md](GAME_TICKET_FLOW.md).

Nenhuma resposta destes endpoints contém `profileId`.

## Seleção de personagem

1. Validar que o personagem pertence à conta autenticada.
2. Atualizar a sessão (Refresh Session ganha `character_id` corrente).
3. Rejeitar personagem de outra conta (`CHARACTER_NOT_FOUND`, sem vazar existência).
4. Retornar dados básicos (`CharacterSummary`).
5. Habilitar emissão de Game Ticket para esse personagem.

## Persistência

| Dado | Onde |
|------|------|
| Identidade, aparência, stats, última posição salva | PostgreSQL |
| Posição em tempo real, presença, sessão de jogo | Redis / engine |
| Snapshot periódico (CharacterSaved) | PostgreSQL, disparado por evento |

## Eventos emitidos/consumidos

O Game Domain emite e consome eventos de domínio
([EVENT_ARCHITECTURE.md](EVENT_ARCHITECTURE.md)):

- Emite: `CharacterSelected`, `CharacterSaved`, futuros `InventoryChanged`,
  `MoneyChanged`, `HousePurchased`, `JobStarted`, `JobFinished`.
- Consome (vindos do Adapter): `PlayerAuthenticated`, `CharacterSpawned`,
  `PlayerDisconnected` — para atualizar `last_played_at`, persistir estado etc.

## Anti-cheat (pontos reservados)

`InventoryValidator` e `PermissionValidator` serão plugados nos serviços deste domínio
na Fase 8. Até lá, os pontos de chamada existem apenas como especificação.
