#Requires -Version 5.1
<#
.SYNOPSIS
  Aplica mitigação SKYRP-WORLD-NPC / V2 no skymp5-client.js
  (bind ACHR + WorldCleaner interior limpa desprotegidos + 16/frame).
  Delega para scripts/patch_world_npc_client.py.
#>
param(
  [string]$ClientJs = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$py = Join-Path $RepoRoot "scripts\patch_world_npc_client.py"
if (-not (Test-Path $py)) { throw "Missing $py" }

if ($ClientJs) {
  python $py $ClientJs
} else {
  python $py
}
exit $LASTEXITCODE
