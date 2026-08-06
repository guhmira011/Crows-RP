# Arquitetura da UI Crows RP (SkyMP + Chromium)

## Visão

Uma única aplicação Chromium (CEF singleton do Skyrim Platform) hospeda:

- HUD persistente (esta etapa)
- Futuro: chat, inventário, banco, menus, profissões

O módulo vive em `integration/skymp-ui/` — **fora** de `upstream/skymp`.

```text
Servidor (HudService) --customPacket--> Cliente plugin --executeJavaScript--> React HUD
React HUD --sendMessage--> browserMessage --> plugin --customPacket--> Servidor
```

## Camadas

1. **shared** — contratos e validação
2. **server/HudService** — fonte autoritativa
3. **client plugin** — bridge, ping, health poll leve, fila pré-`ui:ready`
4. **React (Zustand)** — renderização; sem Redux nesta versão

## Browser existente

- URL: `file:///Data/Platform/UI/index.html` (`skymp5-front`)
- Plugin injeta `#crows-rp-root` + `UI/crows/crows-hud.{js,css}`
- Não chama `browser.create` (API inexistente)
- `pointer-events: none` no HUD; background transparente

## Feature flags

`Data/Platform/Plugins/crows-ui-features.json` (e defaults em shared):

```json
{
  "hud": true,
  "notifications": true,
  "hunger": false,
  "profession": true,
  "faction": true,
  "currency": true,
  "latency": true
}
```

## Valores provisórios

| Campo | Fonte atual | Nota |
|-------|-------------|------|
| characterName | Internal API `characterName` | Autoritativo |
| level | default `1` | Sem Level Service |
| profession/faction | `null` | Providers null |
| gold | `0` | ProvisionalEconomy |
| hunger | `100`, flag off | DefaultHungerProvider |
| health | ator local (≤5 Hz) | Parcialmente client-side v1 |
| latency | PingService RTT | Cliente |

## Prevenção de tela preta

- Sem overlay fullscreen opaco
- `ErrorBoundary` → render `null`
- Timeout/fila de init; feature `hud:false` desliga o módulo
- Reutiliza CEF stock (não substitui `index.html`)
