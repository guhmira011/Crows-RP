# Contrato de eventos do HUD

## Eventos

| Evento | Direção | Payload |
|--------|---------|---------|
| `ui:ready` | UI → client | `{ at?: number }` |
| `hud:requestState` | client → server | `{}` |
| `hud:init` | server → UI | `PlayerHudState` |
| `hud:identity:update` | server → UI | `HudIdentityChanged` (parcial) |
| `hud:vitals:update` | server → UI | `HudVitalsChanged` |
| `hud:economy:update` | server → UI | `HudEconomyChanged` |
| `hud:connection:update` | client/server → UI | `HudConnectionChanged` |
| `hud:ping` | client → server | `{ nonce, clientSentAt }` |
| `hud:pong` | server → client | `{ nonce }` |
| `notification:show` | server → UI | `UiNotification` |
| `notification:clear` | server/UI | `id` ou null |
| `ui:show` / `ui:hide` | client → UI | null |

Wire format SkyMP: `customPacketType` = nome do evento + campos do payload no mesmo JSON.

## Regras

- Updates **incrementais** — não reenviar estado completo a cada campo
- Cliente **não** pode enviar `hud:economy:update` / `hud:identity:update` / `hud:init`
- Payloads inválidos → rejeitar, manter estado anterior, logar tipo do erro

## Health (v1)

- Fonte: `Game.getPlayer().getActorValue("Health")` / `getActorValueMax`
- Polling ≤ 5 Hz no cliente; UI atualiza se valor mudou
- **Risco:** parcialmente client-side
- **Futuro:** sync autoritativa no servidor; rejeitar health > max servidor

## Level

Não misturar nível vanilla e nível RP. Até existir Character Level Service, o servidor envia `level: 1` explicitamente.
