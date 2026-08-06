#Requires -Version 5.1
<#
.SYNOPSIS
  Executa testes do módulo skymp-ui e imprime checklist in-game.
#>
param(
  [switch]$SkipInstall
)

$ErrorActionPreference = "Stop"
$UiRoot = Split-Path -Parent $PSScriptRoot
$RepoRoot = Split-Path -Parent (Split-Path -Parent $UiRoot)

& (Join-Path $PSScriptRoot "Build-SkyMpUi.ps1") -Configuration Development
if ($LASTEXITCODE -ne 0) { throw "Build/test falhou" }

Write-Host @"

=== Checklist in-game (HUD_LOCAL_TEST.md) ===
1. Skyrim inicia sem tela preta
2. HUD aparece (CROWS RP)
3. Background transparente
4. Nome do personagem autenticado
5. Nivel (default 1 ate Level Service)
6. Ping atualiza (~5s)
7. Cliente nao altera ouro/nivel no servidor
8. F2 nao quebra permanentemente o HUD
9. Menus Skyrim nao travam
10. Comparar FPS HUD on/off
11. Disconnect → OFFLINE
12. Reconnect → novo hud:init

"@

exit 0
