#Requires -Version 5.1
$ErrorActionPreference = "Stop"
$RepoRoot = "c:\Projeto SKYRP"
$src = Join-Path $RepoRoot "integration\skymp-ui\dist\client\crows-ui-client.js"
if (-not (Test-Path $src)) { throw "missing $src" }

$targets = @(
  (Join-Path $env:LOCALAPPDATA "CrowsRP\ClientProfile\official\current\Data\Platform\Plugins\crows-ui-client.js"),
  (Join-Path $RepoRoot "runtime\client-staging\Data\Platform\Plugins\crows-ui-client.js"),
  (Join-Path $RepoRoot "artifacts\client-package\content\Data\Platform\Plugins\crows-ui-client.js")
)

foreach ($t in $targets) {
  $dir = Split-Path $t -Parent
  if (-not (Test-Path $dir)) {
    Write-Host "skip (no dir): $t"
    continue
  }
  Copy-Item $src $t -Force
  Write-Host "copied → $t"
}

# Atualiza hash no manifest do perfil oficial para o launcher nao reverter
$profileRoot = Join-Path $env:LOCALAPPDATA "CrowsRP\ClientProfile\official\current"
$manifestPath = Join-Path $profileRoot "manifest.json"
$pluginRel = "Data/Platform/Plugins/crows-ui-client.js"
$pluginPath = Join-Path $profileRoot ($pluginRel -replace '/', '\')
if ((Test-Path $manifestPath) -and (Test-Path $pluginPath)) {
  $hash = (Get-FileHash $pluginPath -Algorithm SHA256).Hash.ToUpperInvariant()
  $size = (Get-Item $pluginPath).Length
  $json = Get-Content $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $updated = $false
  foreach ($e in @($json)) {
    $rel = ([string]$e.relativeDestination) -replace '\\', '/'
    if ($rel -ieq $pluginRel) {
      $e.sha256 = $hash
      $e.size = $size
      $updated = $true
      Write-Host "manifest hash atualizado: $hash size=$size"
    }
  }
  if (-not $updated) {
    Write-Host "WARN: entrada $pluginRel nao encontrada no manifest"
  } else {
    $json | ConvertTo-Json -Depth 8 | Set-Content $manifestPath -Encoding UTF8
  }
}

# Confirma handler no perfil
$hit = Select-String -Path $pluginPath -Pattern "loot:openCorpse" -SimpleMatch -ErrorAction SilentlyContinue
if ($hit) { Write-Host "OK: loot:openCorpse presente no perfil" } else { Write-Host "FAIL: loot:openCorpse AUSENTE" }
