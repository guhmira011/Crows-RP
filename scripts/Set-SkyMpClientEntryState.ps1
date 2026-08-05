<#
.SYNOPSIS
  Desativa/reativa de forma reversivel a entrada do cliente SkyMP (skymp5-client.js).
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('Disable', 'Enable', 'Status')]
  [string]$Action,
  [string]$SkyrimPath = ""
)

$ErrorActionPreference = "Stop"
. "$PSScriptRoot\SkyMpClientCommon.ps1"

$statePath = Get-InstallStatePath
$sk = $SkyrimPath
if (-not $sk -and (Test-Path $statePath)) {
  $sk = (Get-Content $statePath -Raw | ConvertFrom-Json).skyrimPath
}
if (-not $sk) { throw "SkyrimPath obrigatorio" }

$plugin = Join-Path $sk "Data\Platform\Plugins\skymp5-client.js"
$disabled = Join-Path $sk "Data\Platform\Plugins\skymp5-client.js.skyrp-disabled"
$meta = Join-Path $script:RepoRoot "runtime\test-profiles\client-1\skymp-entry-disable.json"

function Write-Meta($obj) {
  New-Item -ItemType Directory -Force -Path (Split-Path $meta) | Out-Null
  Write-Utf8NoBom $meta ($obj | ConvertTo-Json -Depth 5)
}

switch ($Action) {
  'Status' {
    Write-Host "plugin exists=$(Test-Path $plugin) disabledExists=$(Test-Path $disabled)"
    if (Test-Path $meta) { Get-Content $meta -Raw }
    break
  }
  'Disable' {
    if (-not (Test-Path $plugin)) {
      if (Test-Path $disabled) { Write-Host "Ja desativado"; break }
      throw "skymp5-client.js nao encontrado"
    }
    Move-Item -LiteralPath $plugin -Destination $disabled -Force
    Write-Meta @{
      at = (Get-Date).ToString('o')
      action = 'Disable'
      from = $plugin
      to = $disabled
      note = 'Reversible rename for Test B (SKSE without SkyMP client entry)'
    }
    Write-Host "Disabled: moved to skymp5-client.js.skyrp-disabled"
    break
  }
  'Enable' {
    if (Test-Path $plugin) { Write-Host "Ja ativo"; break }
    if (-not (Test-Path $disabled)) { throw "Arquivo .skyrp-disabled ausente" }
    Move-Item -LiteralPath $disabled -Destination $plugin -Force
    Write-Meta @{
      at = (Get-Date).ToString('o')
      action = 'Enable'
      restored = $plugin
    }
    Write-Host "Enabled: skymp5-client.js restored"
    break
  }
}
