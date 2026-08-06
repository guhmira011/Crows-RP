#Requires -Version 5.1
<#
.SYNOPSIS
  Compila o módulo integration/skymp-ui (client plugin + React HUD + server).

.PARAMETER Configuration
  Development | Production

.PARAMETER Clean
  Limpa dist/ antes do build

.PARAMETER DeployToStaging
  Copia artefatos para runtime/client-staging (não instala no Skyrim)

.PARAMETER SkipTests
  Pula testes
#>
param(
  [ValidateSet("Development", "Production")]
  [string]$Configuration = "Production",
  [switch]$Clean,
  [switch]$DeployToStaging,
  [switch]$SkipTests
)

$ErrorActionPreference = "Stop"
$UiRoot = Split-Path -Parent $PSScriptRoot
$RepoRoot = Split-Path -Parent (Split-Path -Parent $UiRoot)
$Dist = Join-Path $UiRoot "dist"

function Assert-Command([string]$Name) {
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "$Name nao encontrado no PATH"
  }
}

Assert-Command "node"
Assert-Command "npm"
$nodeVer = node -v
Write-Host "Node: $nodeVer | Configuration: $Configuration"

if ($Clean -and (Test-Path $Dist)) {
  Remove-Item $Dist -Recurse -Force
  Write-Host "Cleaned $Dist"
}
New-Item -ItemType Directory -Force -Path $Dist | Out-Null

Push-Location (Join-Path $UiRoot "client")
try {
  Write-Host "== client plugin =="
  if (Test-Path "package-lock.json") {
    npm ci
  } else {
    npm install
  }
  if ($LASTEXITCODE -ne 0) { throw "npm install client falhou" }
  npm run typecheck
  if ($LASTEXITCODE -ne 0) { throw "typecheck client falhou" }
  if (-not $SkipTests) {
    npm run test
    if ($LASTEXITCODE -ne 0) { throw "testes client falharam" }
  } else {
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "build client falhou" }
  }
}
finally { Pop-Location }

Push-Location (Join-Path $UiRoot "client\ui")
try {
  Write-Host "== React HUD UI =="
  if (Test-Path "package-lock.json") {
    npm ci
  } else {
    npm install
  }
  if ($LASTEXITCODE -ne 0) { throw "npm install ui falhou" }
  npm run typecheck
  if ($LASTEXITCODE -ne 0) { throw "typecheck ui falhou" }
  if (-not $SkipTests) {
    npm run test
    if ($LASTEXITCODE -ne 0) { throw "testes ui falharam" }
  }
  npm run build
  if ($LASTEXITCODE -ne 0) { throw "build ui falhou" }
}
finally { Pop-Location }

Push-Location (Join-Path $UiRoot "server")
try {
  Write-Host "== server HudService =="
  if (Test-Path "package-lock.json") {
    npm ci
  } else {
    npm install
  }
  if ($LASTEXITCODE -ne 0) { throw "npm install server falhou" }
  npm run typecheck
  if ($LASTEXITCODE -ne 0) { throw "typecheck server falhou" }
  if (-not $SkipTests) {
    npm run test
    if ($LASTEXITCODE -ne 0) { throw "testes server falharam" }
  } else {
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "build server falhou" }
  }
}
finally { Pop-Location }

# Manifesto de artefatos + hashes (nao copia para Skyrim)
$artifacts = @()
$paths = @(
  (Join-Path $Dist "client\crows-ui-client.js"),
  (Join-Path $Dist "ui\crows-hud.js"),
  (Join-Path $Dist "ui\crows-hud.css"),
  (Join-Path $Dist "server\server\src\index.js")
)
# server out: dist/server/src when building from server/ with rootDir ..
$serverIndex = Join-Path $UiRoot "server\dist\server\src\index.js"
if (Test-Path $serverIndex) {
  $copyServer = Join-Path $Dist "server-bundle"
  New-Item -ItemType Directory -Force -Path $copyServer | Out-Null
  Copy-Item (Join-Path $UiRoot "server\dist\*") $copyServer -Recurse -Force
}

Write-Host "`nArtefatos:"
Get-ChildItem $Dist -Recurse -File | ForEach-Object {
  $hash = (Get-FileHash $_.FullName -Algorithm SHA256).Hash
  $rel = $_.FullName.Substring($Dist.Length).TrimStart('\')
  Write-Host ("  {0}  {1}  {2}" -f $rel, $_.Length, $hash)
  $artifacts += [ordered]@{ path = $rel; size = $_.Length; sha256 = $hash }
}

$manifestPath = Join-Path $Dist "build-manifest.json"
@{
  configuration = $Configuration
  builtAt = (Get-Date).ToString("o")
  artifacts = $artifacts
} | ConvertTo-Json -Depth 5 | Set-Content -Path $manifestPath -Encoding UTF8

Write-Host "Manifest: $manifestPath"
Write-Host "Upstream SkyMP NAO foi modificado."

if ($DeployToStaging) {
  & (Join-Path $PSScriptRoot "Deploy-SkyMpUi.ps1") -Destination (Join-Path $RepoRoot "runtime\client-staging") -SkipBackup
}

Write-Host "Build-SkyMpUi OK"
exit 0
