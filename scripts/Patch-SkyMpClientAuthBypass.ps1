#Requires -Version 5.1
<#
.SYNOPSIS
  Aplica o bypass SKYRP da UI AUTHORIZATION no skymp5-client.js de staging
  (fora do upstream). Idempotente se o marcador SKYRP-BYPASS já existir.
#>
param(
  [string]$ClientJs = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
if (-not $ClientJs) {
  $ClientJs = Join-Path $RepoRoot "runtime\client-staging\Data\Platform\Plugins\skymp5-client.js"
}

if (-not (Test-Path $ClientJs)) {
  throw "Arquivo não encontrado: $ClientJs"
}

$text = Get-Content -Path $ClientJs -Raw -Encoding UTF8
if ($text -match "SKYRP-BYPASS") {
  Write-Host "OK: bypass já presente em $ClientJs"
  exit 0
}

Write-Host "AVISO: este script só verifica o marcador."
Write-Host "O patch completo está versionado em runtime/client-staging/.../skymp5-client.js"
Write-Host "Se você regenerou o cliente a partir do upstream, reaplicique o patch SKYRP-BYPASS manualmente"
Write-Host "ou restaure o arquivo de staging do repositório."
exit 1
