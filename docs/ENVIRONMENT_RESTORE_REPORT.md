# Relatório de restauração do ambiente

Data: 2026-08-05  
Ação: encerrar investigação SkyMP / black screen; reverter experimentos temporários.

## Restaurado agora

| Item | Ação | Resultado |
|------|------|----------|
| `SkyrimSoulsRE.dll` | `Set-SkyrimSoulsReState.ps1 -State Enabled` | DLL ativa; `.disabled` ausente; SHA-256 confere |
| `SkyrimPrefs.ini` | `Set-SkyrimWindowedTestPrefs.ps1 -Action Restore` | `bFull Screen=1`, `bBorderless=1` (backup pré-teste) |
| `skymp5-client.js` | Verificado | Ativo (nunca ficou `.skyrp-disabled` neste run) |
| Qualquer `*.disabled` em `Data/SKSE/Plugins` | Auditoria | **Nenhum** restante |
| Upstream `upstream/skymp` | `git status` | `main` limpo @ `2d1ead30` |
| Patches C++/TS temporários `[BLACK_SCREEN_DIAG]` | N/A | **Nunca aplicados** |
| Launcher `SkyrimRPLauncher` | Inspeção | Intacto (não modificado nestas etapas de diagnóstico) |

Estado registado: `runtime/test-state/skyrim-souls-re.json` → `status: Enabled`.

## O que permanece (intencional / projeto)

### Em `Projeto SKYRP` (não apagar)

- Scripts PowerShell em `scripts/`
- Documentação em `docs/`
- `runtime/` (logs, reports, backups, staging, test-state, test-profiles)
- Clone/build `upstream/skymp` (fonte sem patches locais)
- Launcher e testes .NET

### Na instalação Steam do Skyrim (trabalho das Etapas 3–4, não “experimento” de SoulsRE)

| Item | Notas |
|------|--------|
| Cliente SkyMP instalado a partir do staging | `Install-SkyMpClient`; estado `runtime/client-install-state.json` |
| Backup pré-install | `runtime/backups/client-install/...` (restauração via `Uninstall-SkyMpClient.ps1` se desejado no futuro) |
| `Data/Platform/PluginsDev` (vazia) | Criada para evitar DirectoryMonitor code 2; **inofensiva**; pode remover-se manualmente se quiser pasta ausente de novo |
| `skymp5-client-settings.txt` | `127.0.0.1:7777`, `profileId: 1` |
| Storage servidor `world/changeForms` | Personagem `ff000000` / `isRaceMenuOpen` etc. (dados de runtime do servidor local) |

Estes **não** foram revertidos: fazem parte do entregável do projeto, não do isolamento SoulsRE/janela.

## Verificação pedida

| Check | Status |
|-------|--------|
| SkyrimSoulsRE ativo | OK |
| Gráficos = backup original do teste | OK (`Fullscreen=1` + `Borderless=1`) |
| Nenhum DLL de teste desabilitado | OK |
| Sem patch temporário no upstream | OK |
| Launcher intacto | OK |
| Servidor/cliente **compilados** (artefactos existentes) | Intactos em `upstream/skymp/build` / `runtime/client-staging` — **não** foi feito rebuild nesta restauração |
| Investigação SkyMP / black screen | **Encerrada** (sem mais alterações de código) |

## Auditoria — criados durante as etapas (permanecem)

### Scripts (`scripts/`)

`SkyMpClientCommon.ps1`, `Check-SkyMpEnvironment.ps1`, `Build-SkyMp.ps1`, `Start/Stop-SkyMpServer.ps1`, `Install/Uninstall-SkyMpClient.ps1`, `Start-SkyMpClient.ps1`, `Collect-SkyMpClientLogs.ps1`, `Test-LocalSkyMpClient.ps1`, `Test-SkyMpPlayerJoin.ps1`, `Test-SkyMpPlayableClient.ps1`, `Set-SkyMpClientEntryState.ps1`, `Set-SkyrimWindowedTestPrefs.ps1`, `Set-SkyrimSoulsReState.ps1`

### Docs (`docs/`) — amostra relevante

Build/arch, join/playable, black screen, SoulsRE compatibility, launcher plans, etc. (+ este relatório e `CLEAN_SKYRIM_TEST_PLAN.md`).

### Runtime (gitignored)

Logs, reports, backups de saves/prefs/client-install, `client-staging`, `test-profiles`, `test-state`, PID/meta do servidor.

## Conclusão da hipótese atual

Protocolo SkyMP (connect / PLAYER_JOINED / actor) validado. Tela preta **não** resolvida ao remover só SkyrimSoulsRE → hipótese forte: **ambiente/mods da instalação atual**. Próximo passo documentado: instalação limpa isolada (`docs/CLEAN_SKYRIM_TEST_PLAN.md`) — **não** implementada agora.
