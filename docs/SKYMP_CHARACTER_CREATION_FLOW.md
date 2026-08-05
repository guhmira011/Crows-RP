# SkyMP Character Creation Flow (Race Menu)

Commit: `2d1ead30`.

## Quem abre o menu

1. **Servidor** (`skymp5-server/ts/systems/spawn.ts`), personagem **novo**:
   - `createActor(...)`
   - `setUserActor(userId, actorId)`
   - `setRaceMenuOpen(actorId, true)` → `PartOne::SetRaceMenuOpen`
2. Mensagem **S→C**: `SetRaceMenuOpen` (`MsgType.SetRaceMenuOpen`, `open: true`) e/ou `CreateActor` com `props.isRaceMenuOpen: true`.
3. **Cliente** (`remoteServer.ts`):
   - Em `CreateActor` com `isMe` + `isRaceMenuOpen` → trata como open.
   - `onSetRaceMenuOpenMessage`: após ~0.3s chama `Game.showRaceMenu()` (menu vanilla `RaceSex Menu`).

Personagem **já existente** (`getActorsByProfileId`): `Loading character` + `setEnabled` + `setUserActor` **sem** forçar race menu (a menos que `isRaceMenuOpen` ainda esteja true no ChangeForm).

## Evento de conclusão (cliente)

Em `sendInputsService.ts` → `sendAppearance()`:

1. Monitora `Ui.isMenuOpen('RaceSex Menu')`.
2. Na transição **aberto → fechado**:
   - `printConsole('Exited from race menu')`
   - Lê aparência com `getAppearance(player)`
   - Envia **C→S** `UpdateAppearance` (`MsgType.UpdateAppearance`, reliable)

Não há skip via protocolo no fluxo normal; o utilizador fecha o menu vanilla.

## Processamento no servidor

`ActionListener::OnUpdateAppearance`:

1. Resolve actor do `userId`.
2. Só aplica se `actor->IsRaceMenuOpen()`:
   - `SetRaceMenuOpen(false)`
   - `SetAppearance(&data)`
   - `SendToNeighbours` (propaga aparência)
3. Dispara evento de gamemode `onUpdateAppearanceAttempt` (sucesso ou blocked).

Se o menu **não** estiver open no servidor, a aparência enviada **não** é aplicada (anti-cheat simples).

## Mensagens

| Direção | Mensagem | Papel |
|---------|----------|--------|
| S→C | `CreateActor` (`isMe`, opcional `isRaceMenuOpen`) | Spawn + flag de criação |
| S→C | `SetRaceMenuOpen { open: true/false }` | Abrir/fechar flag |
| C→S | `UpdateAppearance { data: Appearance }` | Confirmação pós-menu |

## Persistência

- Estado em `MpChangeForm`: `isRaceMenuOpen`, `appearanceDump`, posição, etc.
- Storage: diretório `world` / `changeForms` (AttachSaveStorage).
- `profileId` liga o actor ao login offline (`gameData.profileId`).
- Na 1ª criação: log `Creating character <hex>` (ex. `ff000000`).
- Em reconexão com actor salvo: `Loading character <hex>`.

## Após conclusão

- `isRaceMenuOpen = false` no servidor.
- Aparência persistida no ChangeForm.
- Cliente continua a enviar inputs (`UpdateMovement`, equipment, etc.).
- Race menu **não** deve reabrir em reconexão se o personagem já tem aparência e flag fechada.

## Relação profileId ↔ personagem

| profileId (offline) | Actor |
|---------------------|--------|
| `1` (settings) | Primeiro personagem típico `ff000000` |
| Mesmo profileId | `getActorsByProfileId` devolve o mesmo actor |

Um profileId ≠ um save Bethesda; é identidade SkyMP no storage do servidor.
