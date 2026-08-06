# SkyMP UI — Crows RP HUD (integration/skymp-ui)

Módulo externo de HUD persistente para o cliente SkyMP + Chromium.
**Não modifica** `upstream/skymp`.

## Conteúdo

| Pasta | Função |
|-------|--------|
| `shared/` | Eventos, payloads, schemas de validação |
| `client/` | Plugin Skyrim Platform (bridge, ping, HUD controller) |
| `client/ui/` | App React (Vite) — HUD + notificações |
| `server/` | `HudService` autoritativo no gamemode |
| `scripts/` | Build / Deploy / Test |
| `dist/` | Artefatos gerados (não commitar obrigatoriamente) |

## Princípio

O **cliente não é fonte de verdade** para nível, ouro, profissão, facção, fome ou permissões.
Esses valores vêm do servidor/backend. Latência é medida no cliente (RTT).

## Build

```powershell
.\integration\skymp-ui\scripts\Build-SkyMpUi.ps1 -Configuration Production
```

Artefatos:

- `dist/client/crows-ui-client.js` → `Data/Platform/Plugins/`
- `dist/ui/crows-hud.js` + `crows-hud.css` → `Data/Platform/UI/crows/`
- `server/dist/...` → gamemode Node (require)

Deploy para staging (não copia para o Skyrim por padrão):

```powershell
.\integration\skymp-ui\scripts\Deploy-SkyMpUi.ps1 -Destination .\runtime\client-staging
```

Depois regenere o pacote oficial:

```powershell
.\scripts\Publish-ClientOfficialPackage.ps1
```

## Bootstrap servidor

```js
const { attachCrowsHud } = require("./skymp-ui-server");
// sessions = auth.registry (PlayerSessionRegistry)
attachCrowsHud({
  svr: mp,
  sessions: auth.registry,
  api: {
    async lookupByProfileId(profileId) {
      // GET /internal/v1/profiles/{id} — inclui characterName
    },
  },
});
```

## Browser

Reutiliza o CEF singleton existente (`file:///Data/Platform/UI/index.html`).
O plugin injeta `#crows-rp-root` + bundle — **não** cria segundo browser.

## Docs

- `docs/SKYMP_UI_TRANSPORT.md`
- `docs/UI_ARCHITECTURE.md`
- `docs/HUD_EVENT_CONTRACT.md`
- `docs/HUD_DESIGN_GUIDE.md`
- `docs/HUD_PERFORMANCE.md`
- `docs/HUD_LOCAL_TEST.md`
- `docs/UI_DEPLOYMENT.md`
