# SkyMP UI Transport — APIs reais (commit `2d1ead30`)

Documento de auditoria. **Não inventar** nomes de API. Fontes:
`upstream/skymp/skyrim-platform/.../skyrimPlatform.ts`,
`upstream/skymp/skymp5-server/ts/scampNative.ts`,
`upstream/skymp/skymp5-client`.

## Resumo

| Direção | Mecanismo real | Função |
|---------|----------------|--------|
| Cliente → Servidor | CustomPacket | `mpClientPlugin.send(json, reliable)` com `t: MsgType.CustomPacket` |
| Servidor → Cliente | CustomPacket | `svr.sendCustomPacket(userId, jsonContent)` |
| Servidor recebe | Evento | `server.on("customPacket", (userId, rawContent) => …)` / `mp.on("customPacket", …)` |
| SP → CEF | Bridge | `browser.executeJavaScript(src)` |
| CEF → SP | Bridge | `window.skyrimPlatform.sendMessage(...args)` → evento `browserMessage` |
| Browser | Singleton CEF | **Não existe** `browser.create` |

## 1. Cliente → Servidor

### Função real

```ts
mpClientPlugin.send(jsonContent: string, reliable: boolean): void
```

### Envelope CustomPacket (cliente)

```ts
{
  t: 1, // MsgType.CustomPacket
  contentJsonDump: string // JSON.stringify({ customPacketType, ... })
}
```

No `skymp5-client`, o envio passa por `emitter.emit("sendMessage", { message, reliability })`
→ `networkingService` → `mpClientPlugin.send`.

### Payload Crows HUD (exemplo)

```json
{
  "customPacketType": "hud:ping",
  "nonce": "a1b2c3",
  "clientSentAt": 12345.6
}
```

### Limitações

- Conteúdo é string JSON; evitar payloads grandes.
- Tamanho máximo de pacote UDP/RakNet **não documentado** formalmente no TypeScript — manter mensagens HUD < 2 KiB.
- `reliable: true` para estado autoritativo; ping pode usar reliable para simplicidade.

## 2. Servidor → Cliente

### Função real

```ts
sendCustomPacket(userId: number, jsonContent: string): void
```

Definida em `scampNative.ts` / `ScampServer`.

### Exemplo real no upstream (`login.ts`)

```ts
ctx.svr.sendCustomPacket(userId, JSON.stringify({
  customPacketType: "loginFailedSessionNotFound"
}));
```

### Recepção no cliente

`mpClientPlugin.tick` entrega pacotes; o `skymp5-client` despacha `CustomPacketMessage`
e serviços leem `contentJsonDump`. O plugin Crows escuta o mesmo canal via serviço
próprio / hook no tick se necessário.

**Nota:** o cliente stock já trata alguns `customPacketType` de login. Tipos `hud:*`
são ignorados pelo stock e tratados pelo plugin Crows via hook
`globalThis.__crowsOnCustomPacket`, instalado pelo patch de staging
`scripts/Patch-SkyMpClientHudRelay.ps1` (marcador `SKYRP-HUD-RELAY`).
O patch **não** altera sources em `upstream/skymp`.

## 3. Servidor — hook gamemode

```ts
mp.on("customPacket", (userId: number, content: string) => void)
// ou System.customPacket(userId, type, content, ctx)
```

No `index.ts` do servidor, `customPacketType` é extraído e removido antes de
chamar `system.customPacket(userId, type, content, ctx)`.

## 4. Bridge CEF ↔ Skyrim Platform

| API | Assinatura | Uso Crows |
|-----|------------|-----------|
| `browser.executeJavaScript` | `(src: string) => void` | Empurrar eventos para `window.__crowsUi` |
| `browser.setVisible` | `(visible: boolean) => void` | Já gerido por `BrowserService` (F2, menus) |
| `browser.isVisible` | `() => boolean` | Diagnóstico |
| `on("browserMessage")` | `BrowserMessageEvent.arguments: unknown[]` | UI → plugin |
| `window.skyrimPlatform.sendMessage` | `(...args: unknown[]) => void` | UI emite `["crows-ui", eventName, payload]` |

### Bootstrap do plugin cliente

O Skyrim Platform **não** registra `require` global (comentado em `SkyrimPlatform.cpp`).
Cada plugin recebe o global `skyrimPlatform` via:

```js
skyrimPlatform = addNativeExports('skyrimPlatform', {})
```

O `crows-ui-client.js` deve chamar `CrowsUiClient.attachToSkyrimPlatform(skyrimPlatform)`
usando esse global — **não** `require("skyrimPlatform")`.

### Não existem

- `browser.create`
- `mp.sendPacket` / `mp.onCustomPacket` (nomes inventados)
- API JS de transparência do overlay CEF

## 5. UI existente

- Entrypoint CEF: `file:///Data/Platform/UI/index.html` (`skymp5-front`)
- Overlay fullscreen singleton (`MyChromiumApp.cpp`)
- Crows **reutiliza** esta instância: injeta `#crows-rp-root` + bundle `UI/crows/*`
- Não criar segundo browser

## 6. Tratamento de erro

| Falha | Comportamento |
|-------|----------------|
| JSON inválido | Log `[CROWS_UI]`, descartar |
| Schema inválido | Rejeitar, manter estado anterior |
| UI não pronta | Fila limitada (100 / 30s) em `NetworkUiBridge` |
| Erro React | `ErrorBoundary` oculta só o HUD |
| customPacket sem sessão | Servidor ignora / não envia dados de outro jogador |

## 7. Vida (health)

API real no ator local:

```ts
Game.getPlayer()?.getActorValue("Health")
Game.getPlayer()?.getActorValueMax("Health")
```

**Risco (v1):** valor lido no cliente e enviado ao servidor apenas como *hint*
opcional; o servidor **não** aceita o cliente como fonte de verdade para ouro/nível.
Health no HUD pode refletir o ator local com polling ≤ 5 Hz até existir sync
autoritativa — documentado em `HUD_EVENT_CONTRACT.md`.
