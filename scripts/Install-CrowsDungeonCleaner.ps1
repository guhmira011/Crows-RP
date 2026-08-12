#Requires -Version 5.1
<#
.SYNOPSIS
  Gera e instala o plugin cliente crows-dungeon-cleaner.js (disable anchors do catálogo).
#>
param(
  [switch]$SkipInstall
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$Pkg = Join-Path $RepoRoot "integration\crows-dungeons"
$Gen = Join-Path $Pkg "scripts\generate-dungeon-cleaner-client.js"
$OutJs = Join-Path $Pkg "client\crows-dungeon-cleaner.js"

Push-Location $Pkg
try {
  node $Gen
} finally {
  Pop-Location
}

if (-not (Test-Path $OutJs)) { throw "Missing $OutJs" }

if ($SkipInstall) {
  Write-Host "Generated only: $OutJs"
  exit 0
}

$targets = @(
  (Join-Path $RepoRoot "runtime\client-staging\Data\Platform\Plugins\crows-dungeon-cleaner.js"),
  (Join-Path $env:LOCALAPPDATA "CrowsRP\ClientProfile\official\current\Data\Platform\Plugins\crows-dungeon-cleaner.js"),
  "C:\Program Files (x86)\Steam\steamapps\common\Skyrim Special Edition\Data\Platform\Plugins\crows-dungeon-cleaner.js"
)

foreach ($t in $targets) {
  $dir = Split-Path -Parent $t
  if (-not (Test-Path $dir)) {
    Write-Host "skip missing dir $dir"
    continue
  }
  Copy-Item $OutJs $t -Force
  Write-Host "installed $t"
}

Write-Host "OK: crows-dungeon-cleaner deployed. Relog no cliente para carregar o plugin."
