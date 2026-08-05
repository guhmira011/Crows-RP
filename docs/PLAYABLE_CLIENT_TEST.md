# Playable Client Test

Date: 2026-08-05
SkyMP: `2d1ead30`
Skyrim SE: 1.6.1170.0 | SKSE loader: 0.2.2.6

## Status

**Aguardando execução manual** do `scripts/Test-SkyMpPlayableClient.ps1`.

### Estado pré-teste (ChangeForm persistido)

| Campo | Valor |
|-------|--------|
| profileId | 1 |
| Actor típico | `ff000000` / formDesc `0` |
| `isRaceMenuOpen` | **true** |
| `appearanceDump` | **null** |
| Interpretação | Race menu **aberto** na sessão anterior; **não** concluído (`UpdateAppearance` não aplicado) |

Último evento confirmado: **RACE_MENU_OPENED** (e PLAYER_JOINED na Etapa 5).  
Primeiro evento ausente: **RACE_MENU_COMPLETED** (`Exited from race menu` / appearance persistida / `isRaceMenuOpen=false`).

## Como concluir PLAYABLE_CLIENT

```powershell
.\scripts\Test-SkyMpPlayableClient.ps1 -Mode Full
```

No jogo: concluir race menu → mover → inventário → >= 30s conectado → (opcional) reconectar.

## Docs de apoio

- `docs/SKYMP_CHARACTER_CREATION_FLOW.md`
- `docs/SKYMP_MOVEMENT_FLOW.md`
- `runtime/test-profiles/client-1/`