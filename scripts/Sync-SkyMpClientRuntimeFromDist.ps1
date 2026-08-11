#Requires -Version 5.1
<#
.SYNOPSIS
  Realinha o runtime SkyrimPlatform do staging com o build/dist/client do mesmo commit SkyMP.

  Problema conhecido: misturar SkyrimPlatform.dll / SkyrimPlatformImpl.dll de uma build
  com skymp5-client.js de outra quebra APIs nativas (ex.: Game.getModCount) e a
  verificação de load order.

  Copia do dist -> staging:
    - Data/SKSE/Plugins/SkyrimPlatform.dll (+ .ini se existir)
    - Data/SKSE/Plugins/MpClientPlugin.dll
    - Data/Platform/Distribution/** (inclui SkyrimPlatformImpl.dll)
    - Data/Platform/Modules/**
    - Data/Platform/Plugins/skymp5-client.js  (baseline; reaplicar patches depois)

  Depois rode:
    .\scripts\Patch-SkyMpClientAuthBypass.ps1
    .\scripts\Patch-SkyMpClientHudRelay.ps1
    .\scripts\Patch-SkyMpClientWorldNpc.ps1
#>
param(
  [string]$DistClient = "",
  [string]$StagingPath = "",
  [switch]$SkipClientJs
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
if (-not $DistClient) {
  $DistClient = Join-Path $RepoRoot "upstream\skymp\build\dist\client"
}
if (-not $StagingPath) {
  $StagingPath = Join-Path $RepoRoot "runtime\client-staging"
}

function Fail([string]$m) { throw $m }

if (-not (Test-Path $DistClient)) {
  Fail "Dist client ausente: $DistClient — compile com scripts/Build-SkyMp.ps1 -ClientAlso"
}
if (-not (Test-Path $StagingPath)) {
  Fail "Staging ausente: $StagingPath"
}

$required = @(
  "Data\SKSE\Plugins\SkyrimPlatform.dll",
  "Data\Platform\Distribution\RuntimeDependencies\SkyrimPlatformImpl.dll",
  "Data\Platform\Plugins\skymp5-client.js",
  "Data\Platform\Modules\skyrimPlatform.ts"
)
foreach ($rel in $required) {
  $p = Join-Path $DistClient $rel
  if (-not (Test-Path $p)) { Fail "Arquivo obrigatorio ausente no dist: $rel" }
}

function Copy-Rel([string]$Rel) {
  $src = Join-Path $DistClient $Rel
  $dst = Join-Path $StagingPath $Rel
  if (-not (Test-Path $src)) {
    Write-Warning "Skip (ausente no dist): $Rel"
    return
  }
  New-Item -ItemType Directory -Force -Path (Split-Path $dst) | Out-Null
  Copy-Item $src $dst -Force
  $h = (Get-FileHash $dst -Algorithm SHA256).Hash.Substring(0, 12)
  Write-Host ("OK {0}  sha256={1}…  size={2}" -f $Rel, $h, (Get-Item $dst).Length)
}

function Copy-Tree([string]$Rel) {
  $src = Join-Path $DistClient $Rel
  $dst = Join-Path $StagingPath $Rel
  if (-not (Test-Path $src)) {
    Write-Warning "Skip tree (ausente no dist): $Rel"
    return
  }
  New-Item -ItemType Directory -Force -Path $dst | Out-Null
  robocopy $src $dst /E /NFL /NDL /NJH /NJS /nc /ns /np | Out-Null
  if ($LASTEXITCODE -ge 8) { Fail "robocopy falhou em $Rel (code=$LASTEXITCODE)" }
  Write-Host "OK tree $Rel"
}

Write-Host "Dist   : $DistClient"
Write-Host "Staging: $StagingPath"
Write-Host "Sincronizando runtime Platform (mesma build)..."

Copy-Rel "Data\SKSE\Plugins\SkyrimPlatform.dll"
Copy-Rel "Data\SKSE\Plugins\SkyrimPlatform.ini"
Copy-Rel "Data\SKSE\Plugins\MpClientPlugin.dll"
Copy-Tree "Data\Platform\Distribution"
Copy-Tree "Data\Platform\Modules"

if (-not $SkipClientJs) {
  Copy-Rel "Data\Platform\Plugins\skymp5-client.js"
  Write-Host ""
  Write-Host "skymp5-client.js restaurado do dist (sem patches SKYRP)."
  Write-Host "Reaplique: Patch-SkyMpClientAuthBypass.ps1 + Patch-SkyMpClientHudRelay.ps1"
} else {
  Write-Host "SkipClientJs: mantido skymp5-client.js do staging"
}

# Prove same-build fingerprint
$plat = Get-FileHash (Join-Path $StagingPath "Data\SKSE\Plugins\SkyrimPlatform.dll") -Algorithm SHA256
$impl = Get-FileHash (Join-Path $StagingPath "Data\Platform\Distribution\RuntimeDependencies\SkyrimPlatformImpl.dll") -Algorithm SHA256
$js = Get-FileHash (Join-Path $StagingPath "Data\Platform\Plugins\skymp5-client.js") -Algorithm SHA256
$fingerprint = @{
  syncedAtUtc = (Get-Date).ToUniversalTime().ToString("o")
  distClient = $DistClient
  skyrimPlatformDllSha256 = $plat.Hash
  skyrimPlatformImplSha256 = $impl.Hash
  skymp5ClientJsSha256 = $js.Hash
}
$fpPath = Join-Path $StagingPath "skymp-runtime-fingerprint.json"
$utf8 = New-Object System.Text.UTF8Encoding $false
[IO.File]::WriteAllText($fpPath, ($fingerprint | ConvertTo-Json), $utf8)
Write-Host "Fingerprint: $fpPath"
Write-Host "Sync concluido."
