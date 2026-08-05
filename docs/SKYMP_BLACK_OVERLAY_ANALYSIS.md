# SkyMP Black Overlay Analysis (CEF / Chromium)

## Papel do browser no cliente

`BrowserService` (`skymp5-client`):

1. Construtor: `browser.setVisible(false)`.
2. No primeiro `update`: **`browser.setVisible(true)`** — overlay CEF torna-se visível cedo.
3. Menus “bad” (incl. **`Menu.RaceSex`**) → `setVisible(false)` enquanto abertos.
4. F2 alterna visibilidade; Esc só tira focus se o browser estiver focado.

Auth offline (`profileId`) **não** abre o widget Discord; mesmo assim o browser fica visível após o primeiro update.

## Evidência CEF (2026-08-05 ~01:21)

- Backend: Tilted UI (legacy); `auto` mode “not implemented”.
- React UI webpack carregou (React DevTools warning).
- Pedidos de rede: Google Fonts; **`ws://127.0.0.1:40001/`** (UI/websocket local — não é a porta 3000 do servidor SkyMP).
- Resolução de captura CEF 2560×1440 alinhada ao desktop.

Isto prova que **há camada Chromium ativa**, potencialmente fullscreen sobre o jogo, até o RaceSex abrir (o que esconderia o browser).

## RaceMenu vs overlay

| Estado | Overlay CEF | RaceSex Scaleform |
|--------|-------------|-------------------|
| Pós-update, pré-RaceSex | Visível (preto/UI React possível) | Fechado |
| RaceSex aberto (se sucesso) | Deveria ocultar (`badMenus`) | Visível |
| Crash antes do RaceSex | Pode ficar preto | Nunca renderiza |

**Não** declarar RaceMenu aberto só por `isRaceMenuOpen=true` no servidor. Sem `MenuOpen`/UI Scaleform/`Exited from race menu`, o menu **não** está confirmado no ecrã.

## Conclusão overlay

- Overlay CEF **pode** contribuir para tela preta **antes** do RaceSex (browser forçado a visible).
- Na sessão com crash (~16 s), a falha fatal é no **pipeline 3D/terreno** (SkyrimSoulsRE), não um stack CEF.
- Hipótese composta: utilizador vê preto (CEF e/ou load exterior) → RaceMenu nunca chega a ser utilizável → em sessão 2 o processo crasha no terrain update.

## O que não fazer

Não apagar UI/CEF sem teste A/B. Preferir: isolar SkyrimSoulsRE, depois F2 (toggle browser) em modo janela, depois RaceMenu.
