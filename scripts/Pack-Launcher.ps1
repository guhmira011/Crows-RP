#Requires -Version 5.1
param(
  [Parameter(Mandatory = $true)][string]$Version,
  [string]$Channel = "stable",
  [string]$ReleaseNotesPath = "",
  [string]$PackId = "SkyrimRP.Launcher",
  [string]$PackTitle = "",
  [string]$MainExe = "SkyrimRPLauncher.exe",
  [string]$PublicHost = "",
  [int]$GamePort = 4000,
  [string]$GameServerId = "",
  [string]$FeedSubPath = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$PublishDir = Join-Path $RepoRoot "artifacts\launcher\publish"
$ReleaseDir = Join-Path $RepoRoot "artifacts\launcher\releases\$Channel"

Write-Host "Publicando $Version antes do pack..."
& (Join-Path $PSScriptRoot "Publish-Launcher.ps1") -Version $Version

if ($PublicHost) {
  $PublicHost = $PublicHost.Trim()
  if (-not $GameServerId) { $GameServerId = "skyrp-local-1" }
  $feedRoot = "http://${PublicHost}:8090"
  $updateSource = if ($FeedSubPath) { "$feedRoot/$FeedSubPath" } else { $feedRoot }
  $hostJson = [ordered]@{
    serverAddress     = $PublicHost
    serverPort        = $GamePort
    apiBaseUrl        = "http://${PublicHost}:8080"
    updateSource      = $updateSource
    clientPackageFeed = "$feedRoot/client"
    modlistFeed       = "$feedRoot/mods"
    gameServerId      = $GameServerId
    updateChannel     = $Channel
  }
  $hostPath = Join-Path $PublishDir "public-host.settings.json"
  $hostJson | ConvertTo-Json | Set-Content -Path $hostPath -Encoding UTF8
  Write-Host "Host do pack: $hostPath"
  Write-Host ($hostJson | ConvertTo-Json)
}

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

if ($PackTitle) {
  $packArgs += @("--packTitle", $PackTitle)
}

if ($ReleaseNotesPath -and (Test-Path $ReleaseNotesPath)) {
  $packArgs += @("--releaseNotes", $ReleaseNotesPath)
}

$vpk = Join-Path $env:USERPROFILE ".dotnet\tools\vpk.exe"
if (-not (Test-Path $vpk)) { $vpk = "vpk" }

Write-Host "Empacotando Velopack $Version canal=$Channel packId=$PackId ..."
& $vpk @packArgs
if ($LASTEXITCODE -ne 0) { throw "vpk pack falhou com código $LASTEXITCODE" }

# Copia para feed local (já coberto por runtime/ no .gitignore)
$feed = Join-Path $RepoRoot "runtime\update-feed\$Channel"
New-Item -ItemType Directory -Force -Path $feed | Out-Null
Copy-Item -Path (Join-Path $ReleaseDir "*") -Destination $feed -Recurse -Force

$setup = Get-ChildItem $feed -Filter "$PackId-$Channel-Setup.exe" | Select-Object -First 1
if (-not $setup) {
  $setup = Get-ChildItem $feed -Filter "*-$Channel-Setup.exe" |
    Where-Object { $_.Name -like "$PackId-*" } |
    Select-Object -First 1
}

$label = if ($Channel -eq "beta") { "Launcher Beta" } else { "Launcher" }
$setupHref = if ($setup) { $setup.Name } else { "$PackId-$Channel-Setup.exe" }
$writeIndex = Join-Path $PSScriptRoot "Write-UpdateFeedIndex.ps1"
& $writeIndex `
  -OutputPath (Join-Path $feed "index.html") `
  -SetupHref $setupHref `
  -SetupLabel "Baixar $label" `
  -LauncherVersion $Version `
  -Channel $Channel `
  -Title "Crows RP - $label" `
  -ClientHrefPrefix "/client"

if ($Channel -eq "beta") {
  & $writeIndex `
    -OutputPath (Join-Path $RepoRoot "runtime\update-feed\index.html") `
    -SetupHref "/beta/$setupHref" `
    -SetupLabel "Baixar $label" `
    -LauncherVersion $Version `
    -Channel $Channel `
    -Title "Crows RP - $label" `
    -ClientHrefPrefix "/client"
}

Write-Host "OK releases: $ReleaseDir"
Write-Host "OK feed local: $feed"
if ($setup) { Write-Host "Setup: $($setup.FullName)" }
Get-ChildItem $feed | Select-Object Name, Length | Format-Table -AutoSize
