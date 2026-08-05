# Black Screen Diagnostic

Date: 2026-08-05  
SkyMP commit: `2d1ead30`  
Skyrim SE: **1.6.1170.0** (x64)  
SKSE loader: **0.2.2.6**  
SkyrimPlatform.dll: **2.9.0.0**  
MpClientPlugin: presente (sem FileVersion SKSE; SHA256 prefix `033D4EA645185B8E`)  
skymp5-client.js SHA256 prefix: `57E9B912D7095966`

## Classification

**Primary:** `BLACK_SCREEN_AFTER_CLIENT_INIT`  

**Accompanying:** `RACEMENU_NOT_RENDERED`  

**Fatal evidence (session ~01:21):** access violation during Tamriel terrain update with **`SkyrimSoulsRE` `BGSTerrainManager_Update_Hook`**, worldspace `0x3C` influenced by **`JKs Skyrim.esp`**.

Not classified as pure `VERSION_INCOMPATIBILITY` (Platform 2.9 + SE 1.6.1170 loaded).  
Not classified as `JAVASCRIPT_FLOW_ABORTED` alone (empty JS error at engine init, but connect + Loading character still occurred).  
`BLACK_OVERLAY` remains a **contributing** hypothesis (CEF `setVisible(true)` before RaceSex).

## Actor / cell state (ChangeForm `0`, after sessions)

| Field | Value |
|-------|--------|
| profileId | 1 |
| formDesc | 0 (`ff000000` runtime) |
| worldOrCellDesc | `3c:Skyrim.esm` (Tamriel) |
| position | ~133857, -61130, 14662 (default startPoints) |
| angle | 0, 0, 72 |
| isDisabled | **true** (esperado após disconnect / `Spawn.disconnect` → `setEnabled(false)`) |
| isRaceMenuOpen | **true** |
| appearanceDump | **null** |

`isRaceMenuOpen=true` **≠** menu renderizado. Apenas flag de servidor / ChangeForm.

## Testes A / B / C

Procedimento preparado (execução visual pelo utilizador):

| Teste | Como | Objetivo |
|-------|------|----------|
| **A** Vanilla | `SkyrimSE.exe` | Menu/mundo sem SKSE/SkyMP |
| **B** SKSE sem SkyMP entry | `.\scripts\Set-SkyMpClientEntryState.ps1 -Action Disable` → `skse64_loader.exe` → depois `-Action Enable` | Platform sem `skymp5-client.js` |
| **C** SKSE + SkyMP | entry Enable + servidor | Reproduzir preto / crash |

Scripts auxiliares:

- `scripts/Set-SkyMpClientEntryState.ps1` (Disable/Enable/Status)
- `scripts/Set-SkyrimWindowedTestPrefs.ps1` (backup + `bFull Screen=0`, `bBorderless=1`; Restore)

**Estado atual:** entry **Enabled** (não deixámos Disable pendente). Preferências de ecrã **não** alteradas automaticamente (ainda `bFull Screen=1` + `bBorderless=1` @ 2560×1440).

Resultados A/B (render) **pendentes de confirmação humana**. O crash da sessão C/com SkyMP já está documentado.

## Primeiro ponto de divergência

Após Platform + CEF + connect/`Loading character`, o cliente **não** apresenta evidência de RaceSex Scaleform; em ~01:21 o processo **crasha** no update de terreno (hook SkyrimSoulsRE) ao carregar exterior Tamriel (mods JK’s / USSEP no contexto do dump).

## PluginsDev

- Pasta `Data/Platform/PluginsDev` existe, vazia.  
- Code 2 histórico = path/file not found; **não** repetido no log 01:21.  
- Code 3 no código C++ é tratado como “ok, still works”; code 2 lança erro JS. Pasta criada mitiga o 2.  
- **Não** é a causa do crash de terreno.

## Overlay CEF

Ver `docs/SKYMP_BLACK_OVERLAY_ANALYSIS.md`. CEF React + `ws://127.0.0.1:40001` ativos; browser forçado visible no first update. Pode mascarar o 3D até RaceSex; RaceSex nunca confirmado.

## Display

`SkyrimPrefs.ini`: `bFull Screen=1`, `bBorderless=1`, 2560×1440 — combinação confusa; teste em janela recomendado (script acima).

## Causa mais provável

1. **Spawn default em Tamriel exterior (`0x3c`)** sob load order pesado (**JK's Skyrim**, USSEP, etc.).  
2. Durante load/update de terreno, **SkyrimSoulsRE 3.1.2** participa do crash (NULL deref no hook do terrain manager).  
3. RaceMenu pedido pelo servidor **não chega a ser utilizável** (preto / crash).  
4. Overlay CEF pode agravar a percepção de “só preto” se o 3D/menu não sobem.

## Correção mínima recomendada (por ordem, sem upstream)

1. **Isolamento:** renomear temporariamente `SkyrimSoulsRE.dll` (+ `.toml`/ini se houver) → repetir Teste C.  
2. Se estável: abrir F2 (toggle browser) e verificar se há 3D/RaceSex por baixo.  
3. **Prefs:** `Set-SkyrimWindowedTestPrefs.ps1 -Action WindowedTest`, retestar; depois `Restore`.  
4. **Config servidor (não ChangeForm manual):** `startPoints` para célula interior estável / menos sobrecarregada (quando testar spawn) — só após (1).  
5. **Não** forçar `appearanceDump` / `showracemenu` / `coc`.  
6. Instrumentação `[BLACK_SCREEN_DIAG]` no TS do cliente — só se (1)–(3) não esclarecerem; branch local + patch, sem push.

## Evidências

- CrashLogger 01:21:56 (AV + SkyrimSoulsRE + Tamriel + JK’s).  
- Server: Loading character / logged as / disconnect.  
- Platform: CEF up; sem PluginsDev error nesta sessão.  
- ChangeForm: race flag open, no appearance.  
- Client log file desatualizado (Jul) — fraco para traces Aug 5.

## Não avançar

Movimento / dois clientes **bloqueados** até tela preta / crash isolados (mínimo: reteste sem SkyrimSoulsRE + confirmação visual RaceSex ou mundo).
