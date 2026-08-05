# Progresso playable (install limpa)

Data: 2026-08-05  
Stack: Skyrim 1.6.1170 + SKSE 2.2.6 + Platform 2.9 + SkyMP `2d1ead30` (sem patches).

## Concluído

| Passo | Estado |
|-------|--------|
| Install limpa + SKSE + Address Library | OK |
| Cliente SkyMP (staging) + Fonts (`client-deps`) | OK — sem Fonts o jogo fechava no boot |
| Servidor local `127.0.0.1:7777` offlineMode | OK |
| `PLAYER_JOINED` (`Loading character` + `logged as`) | OK |
| Tela preta no menu/mundo (browser off) | **Resolvido (confirmação utilizador)** |
| UI real `skymp5-front` (`build.js` + assets) | OK — `scripts/Build-SkyMpFront.ps1` |
| Browser `tilted` + UI + sessão ≥35s após join | OK — `PLAYER_JOINED_STABLE_WITH_UI` |

## Estado do personagem (ChangeForm `0`)

- `profileId=1`, form `ff000000`
- `isRaceMenuOpen=true`, `appearanceDump` ainda vazio até fechares o RaceSex Menu
- Mundo: Tamriel `3c:Skyrim.esm`

## O que fazer agora (manual)

1. Com o jogo aberto (ou `.\scripts\Start-SkyMpClient.ps1` se fechou), completa o **RaceSex Menu** vanilla e fecha-o.
2. Confirma no servidor/ChangeForm: `isRaceMenuOpen=false` e `appearanceDump` preenchido.
3. Anda um pouco no mundo → classificar `PLAYABLE_CLIENT` / movimento.
4. Opcional: `.\scripts\Test-SkyMpPlayableClient.ps1` com atestação.

## Comandos úteis

```powershell
.\scripts\Start-SkyMpServer.ps1 -HostAddress 127.0.0.1 -Port 7777
.\scripts\Build-SkyMpFront.ps1 -InstallToGame   # rebuild UI
.\scripts\Start-SkyMpClient.ps1
.\scripts\Collect-SkyMpClientLogs.ps1
```

`SkyrimPlatform.ini` → `BackendName = tilted` (com UI instalada).

## Ainda não

- Dois clientes / multiplayer local
- Gamemode RP custom
- UI/front em CI/`BUILD_FRONT` CMake (usa PAT); build local via script acima
