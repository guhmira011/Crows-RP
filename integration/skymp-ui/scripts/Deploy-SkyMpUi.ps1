#Requires -Version 5.1
<#
.SYNOPSIS
  Copia artefatos do skymp-ui para staging/official permitido.
  Nao publica secrets. Nao copia node_modules.
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$Destination,
  [switch]$SkipBackup,
  [switch]$UpdateOfficialManifestHint
)

$ErrorActionPreference = "Stop"
$UiRoot = Split-Path -Parent $PSScriptRoot
$RepoRoot = Split-Path -Parent (Split-Path -Parent $UiRoot)
$Dist = Join-Path $UiRoot "dist"

$destFull = [System.IO.Path]::GetFullPath($Destination)
$allowed = @(
  [System.IO.Path]::GetFullPath((Join-Path $RepoRoot "runtime\client-staging")),
  [System.IO.Path]::GetFullPath((Join-Path $RepoRoot "artifacts\client-package\content")),
  [System.IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA "CrowsRP\ClientProfile\official\current"))
)

$ok = $false
foreach ($a in $allowed) {
  if ($destFull.Equals($a, [System.StringComparison]::OrdinalIgnoreCase) -or
      $destFull.StartsWith($a + [IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) {
    $ok = $true
    break
  }
}
# Também permitir pastas sob runtime/ e artifacts/
if (-not $ok) {
  $runtime = [System.IO.Path]::GetFullPath((Join-Path $RepoRoot "runtime"))
  $artifacts = [System.IO.Path]::GetFullPath((Join-Path $RepoRoot "artifacts"))
  if ($destFull.StartsWith($runtime, [StringComparison]::OrdinalIgnoreCase) -or
      $destFull.StartsWith($artifacts, [StringComparison]::OrdinalIgnoreCase)) {
    $ok = $true
  }
}
if (-not $ok) {
  throw "Destino nao permitido: $destFull (use staging/artifacts/official)"
}

$pluginSrc = Join-Path $Dist "client\crows-ui-client.js"
$hudJs = Join-Path $Dist "ui\crows-hud.js"
$hudCss = Join-Path $Dist "ui\crows-hud.css"
$featuresSrc = Join-Path $UiRoot "client\features.json"

foreach ($f in @($pluginSrc, $hudJs, $hudCss)) {
  if (-not (Test-Path $f)) { throw "Artefato ausente (rode Build-SkyMpUi.ps1): $f" }
}

$pluginDest = Join-Path $destFull "Data\Platform\Plugins\crows-ui-client.js"
$uiDestDir = Join-Path $destFull "Data\Platform\UI\crows"
$featuresDest = Join-Path $destFull "Data\Platform\Plugins\crows-ui-features.json"

if (-not $SkipBackup -and (Test-Path $pluginDest)) {
  $bak = Join-Path $destFull ("Data\Platform\Plugins\_backup_crows_ui_" + (Get-Date -Format "yyyyMMdd_HHmmss"))
  New-Item -ItemType Directory -Force -Path $bak | Out-Null
  Copy-Item $pluginDest $bak -Force -ErrorAction SilentlyContinue
  if (Test-Path $uiDestDir) { Copy-Item $uiDestDir $bak -Recurse -Force -ErrorAction SilentlyContinue }
  Write-Host "Backup: $bak"
}

New-Item -ItemType Directory -Force -Path (Split-Path $pluginDest) | Out-Null
New-Item -ItemType Directory -Force -Path $uiDestDir | Out-Null

Copy-Item $pluginSrc $pluginDest -Force
Copy-Item $hudJs (Join-Path $uiDestDir "crows-hud.js") -Force
Copy-Item $hudCss (Join-Path $uiDestDir "crows-hud.css") -Force
if (Test-Path $featuresSrc) {
  Copy-Item $featuresSrc $featuresDest -Force
}

$staleDevPlugin = Join-Path $destFull "Data\Platform\PluginsDev\crows-ui-client.js"
if (Test-Path $staleDevPlugin) {
  Remove-Item $staleDevPlugin -Force
  Write-Host "Removido PluginsDev/crows-ui-client.js (duplicata que destrói overlays)"
}

Write-Host "Deployed plugin → $pluginDest"
Write-Host "Deployed UI → $uiDestDir"

# Relay CustomPacket → plugin (staging only; nao toca upstream sources)
$clientJs = Join-Path $destFull "Data\Platform\Plugins\skymp5-client.js"
if (Test-Path $clientJs) {
  & (Join-Path $RepoRoot "scripts\Patch-SkyMpClientHudRelay.ps1") -ClientJs $clientJs
}

# Validar hashes
$h1 = (Get-FileHash $pluginDest -Algorithm SHA256).Hash
$h2 = (Get-FileHash (Join-Path $uiDestDir "crows-hud.js") -Algorithm SHA256).Hash
Write-Host "sha256 plugin=$h1"
Write-Host "sha256 hud.js=$h2"

Write-Host "NOTA: regenerar manifesto oficial com Publish-ClientOfficialPackage.ps1 a partir do disco final."
if ($UpdateOfficialManifestHint) {
  Write-Host "Hint: .\scripts\Publish-ClientOfficialPackage.ps1"
}

Write-Host "Deploy-SkyMpUi OK"
exit 0
