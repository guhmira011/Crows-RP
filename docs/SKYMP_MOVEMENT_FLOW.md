# SkyMP Movement Flow (mínimo)

Commit: `2d1ead30`. Sem otimizações — apenas o caminho real.

## Origem (cliente)

`sendInputsService.ts` → `sendMovement()`:

1. Obtém o owner local (`getInputOwner`) — normalmente o jogador.
2. Lê movimento via `getMovement(owner, form)`.
3. Emite `sendMessageWithRefrId` com:

```text
MsgType.UpdateMovement  (t = 2)
data: { pos, rot, worldOrCell, runMode, flags... }
reliability: unreliable
```

## Frequência

```text
sendMovementRateMs = 130
```

No máximo ~7–8 updates/s por refr, se o tick de input continuar a correr.

## Transporte

`NetworkingService` / `MpClientPlugin.Send` (UDP). Sem log por pacote no caminho feliz.

## Servidor

`PacketParser` → `ActionListener::OnUpdateMovement`:

1. `SendToNeighbours` (reencaminha a peers).
2. `MovementValidation::Validate` (anti-teleport / célula).
3. Se válido:
   - `actor->SetPos(..., CalledByUpdateMovement)`
   - `actor->SetAngle(...)`
   - flags (jump, weapon drawn, block, sneak)
4. Se inválido: return cedo (sem aplicar).

Não há mensagem de log padrão por cada `UpdateMovement` bem-sucedido.

## Armazenamento

Última posição fica no actor em memória (`MpActor` / ChangeForm). Persistência periódica via SaveStorage (`world/changeForms`).

## Aplicação noutros clientes

Vizinhos recebem o mesmo `UpdateMovement` (ou estado derivado) e `remoteServer.onUpdateMovementMessage` atualiza o form model local.

## Evidências úteis em testes

Como o servidor **não** loga cada movimento:

| Evidência | Fonte |
|-----------|--------|
| `Exited from race menu` | console cliente (pré-condição para jogar) |
| Sessão sem `disconnect` ≥ 30s após join | stdout servidor |
| Atualização de `world/changeForms` após sessão | filesystem |
| Traces cliente `Spawning...` / `moveRefrToPosition` | logTrace (se capturado) |
| Atestado manual de movimento | relatório do teste |

Não inventar nomes de log de movimento que o código não emite.
