# Detecção de componentes alterados (deploy)

Comparação: `git diff --name-only <prev>..<new>` no checkout Crows-RP.

| Paths | Ação |
|-------|------|
| `backend/**` | build/deploy `backend` |
| `integration/skymp-auth/**` | rebuild runtime SkyMP + restart `skymp-server` |
| `integration/skymp-hud/**` | rebuild artefatos HUD + restart correspondente |
| `SkyrimRPLauncher/**`, `scripts/Pack-Launcher.ps1`, `scripts/Publish-Launcher.ps1` | **não** reinicia servidor; pipeline de launcher separado |
| `deploy/**`, `compose.yml`, `compose.production.yml`, `docker/**` | deploy completo |
| indeterminado / falha na detecção | deploy completo |

Se múltiplos grupos casarem, une as ações (união). Launcher nunca dispara restart do stack de jogo.
