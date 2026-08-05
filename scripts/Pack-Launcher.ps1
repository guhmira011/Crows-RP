#Requires -Version 5.1
param(
  [Parameter(Mandatory = $true)][string]$Version,
  [string]$Channel = "stable",
  [string]$ReleaseNotesPath = "",
  [string]$PackId = "SkyrimRP.Launcher",
  [string]$MainExe = "SkyrimRPLauncher.exe"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$PublishDir = Join-Path $RepoRoot "artifacts\launcher\publish"
$ReleaseDir = Join-Path $RepoRoot "artifacts\launcher\releases\$Channel"

Write-Host "Publicando $Version antes do pack..."
& (Join-Path $PSScriptRoot "Publish-Launcher.ps1") -Version $Version

# Mantém releases anteriores no mesmo canal (necessário para deltas / upgrade).
New-Item -ItemType Directory -Force -Path $ReleaseDir | Out-Null

# Garante ferramenta vpk na mesma major do NuGet Velopack 1.2.0
dotnet tool update -g vpk --version 1.2.0 2>$null
if ($LASTEXITCODE -ne 0) {
  dotnet tool install -g vpk --version 1.2.0
}

$packArgs = @(
  "pack",
  "--packId", $PackId,
  "--packVersion", $Version,
  "--packDir", $PublishDir,
  "--mainExe", $MainExe,
  "--channel", $Channel,
  "--outputDir", $ReleaseDir
)

if ($ReleaseNotesPath -and (Test-Path $ReleaseNotesPath)) {
  $packArgs += @("--releaseNotes", $ReleaseNotesPath)
}

$vpk = Join-Path $env:USERPROFILE ".dotnet\tools\vpk.exe"
if (-not (Test-Path $vpk)) { $vpk = "vpk" }

Write-Host "Empacotando Velopack $Version canal=$Channel ..."
& $vpk @packArgs
if ($LASTEXITCODE -ne 0) { throw "vpk pack falhou com código $LASTEXITCODE" }

# Copia para feed local (já coberto por runtime/ no .gitignore)
$feed = Join-Path $RepoRoot "runtime\update-feed\$Channel"
New-Item -ItemType Directory -Force -Path $feed | Out-Null
Copy-Item -Path (Join-Path $ReleaseDir "*") -Destination $feed -Recurse -Force

Write-Host "OK releases: $ReleaseDir"
Write-Host "OK feed local: $feed"
Write-Host "Setup: $ReleaseDir\${PackId}-*-$Channel-Setup.exe (ou similar)"
Get-ChildItem $ReleaseDir | Select-Object Name, Length | Format-Table -AutoSize
