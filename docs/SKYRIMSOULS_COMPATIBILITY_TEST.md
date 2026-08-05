# SkyrimSoulsRE Compatibility Test

Date: 2026-08-05  
SkyMP: `2d1ead30`

## Setup

| Change | Detail |
|--------|--------|
| SkyrimSoulsRE | `.dll` → `.dll.disabled` (INI/PDB intactos) |
| Windowed | `bFull Screen=0`, `bBorderless=1` |
| Spawn / ChangeForm / upstream | inalterados |

## Observação do utilizador

- **Tudo preto**
- **RaceMenu não aparece**

## Evidência automática (sessão ~01:26–01:29)

| Métrica | Com SoulsRE (01:21) | Sem SoulsRE (01:26) |
|---------|---------------------|---------------------|
| Crash ~16 s / terrain hook | sim | **não** |
| SkyrimSoulsRE no SKSE | carregado | **ausente** |
| Duração até disconnect | ~16 s (crash) | **~2,5 min** (fecho/stop) |
| `Loading character ff000000` | sim | sim |
| `Exited from race menu` | não | **não** |
| `appearanceDump` | null | **null** |
| `isRaceMenuOpen` (servidor) | true | true (≠ menu visível) |

Logs: `runtime/logs/soulsre-test/20260805-012919/`  
Detalhe: `runtime/reports/SKYRIMSOULS_TEST_20260805-012610.md`

## Classificação final deste teste

1. **`SKYRIMSOULS_PARTIAL_CONFLICT`** — crash/hook de terreno **eliminados** sem a DLL; tela preta **permanece**.
2. **`RACEMENU_STILL_NOT_RENDERED`** — confirmado pelo utilizador + sem aparência persistida.
3. **`BLACK_OVERLAY_CONFIRMED`** — **não** (F2 não reportado nesta passagem).
4. **`INVALID_EXTERIOR_SPAWN_SUSPECTED`** — próximo suspeito (Tamriel `0x3C` + JK’s; SoulsRE e crash já isolados parcialmente).

**Não** `SKYRIMSOULS_CONFLICT_CONFIRMED` (mundo/RaceMenu não voltaram).  
**Não** `SKYRIMSOULS_NOT_CAUSAL` (crash mudou de forma clara).

## Próximo passo (uma variável)

Não reativar SoulsRE ainda se fores testar spawn.

1. Opcional rápido: nova sessão sem SoulsRE, **só F2** → se revelar 3D/menu ⇒ overlay.  
2. **Não** misturar com `startPoints` no mesmo run.  
3. Só depois: teste isolado de `startPoints` (célula interior estável) **sem** outras mudanças — se exterior for a causa.

## Restore (concluído 2026-08-05)

```powershell
.\scripts\Set-SkyrimSoulsReState.ps1 -State Enabled   # feito
.\scripts\Set-SkyrimWindowedTestPrefs.ps1 -Action Restore  # feito
```

Ver `docs/ENVIRONMENT_RESTORE_REPORT.md`. Investigação encerrada; próximo planeamento: `docs/CLEAN_SKYRIM_TEST_PLAN.md`.
