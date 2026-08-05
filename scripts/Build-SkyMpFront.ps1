<#
.SYNOPSIS
  Compila skymp5-front e instala em dist/client, staging e (opcional) Skyrim.
#>
[CmdletBinding()]
param(
  [string]$SkyrimPath = "",
  [switch]$InstallToGame,
  [switch]$SkipYarnInstall
)

$ErrorActionPreference = "Stop"
. "$PSScriptRoot\SkyMpClientCommon.ps1"

$RepoRoot = $script:RepoRoot
$Front = Join-Path $RepoRoot "upstream\skymp\skymp5-front"
$OutUi = Join-Path $RepoRoot "upstream\skymp\build\dist\client\Data\Platform\UI"
$StagingUi = Join-Path $RepoRoot "runtime\client-staging\Data\Platform\UI"
$ConfigJs = Join-Path $Front "config.js"

if (-not (Test-Path $Front)) { throw "skymp5-front ausente: $Front" }
if (-not (Get-Command yarn -ErrorAction SilentlyContinue)) { throw "yarn ausente" }

if (-not (Test-Path $ConfigJs)) {
  @"
module.exports = {
  outputPath: "../build/dist/client/Data/Platform/UI",
};
"@ | Set-Content -Path $ConfigJs -Encoding UTF8
  Write-Host "Criado config.js -> $OutUi"
}

New-Item -ItemType Directory -Force -Path $OutUi | Out-Null

Push-Location $Front
try {
  if (-not $SkipYarnInstall) {
    Write-Host "yarn install..."
    yarn install --frozen-lockfile
    if ($LASTEXITCODE -ne 0) {
      Write-Host "frozen-lockfile falhou; tentando yarn install..."
      yarn install
    }
    if ($LASTEXITCODE -ne 0) { throw "yarn install falhou ($LASTEXITCODE)" }
  }
  Write-Host "yarn build..."
  yarn build
  if ($LASTEXITCODE -ne 0) { throw "yarn build falhou ($LASTEXITCODE)" }
}
finally {
  Pop-Location
}

if (-not (Test-Path (Join-Path $OutUi "build.js"))) {
  throw "build.js nao gerado em $OutUi"
}
if (-not (Test-Path (Join-Path $OutUi "index.html"))) {
  throw "index.html nao gerado em $OutUi"
}

New-Item -ItemType Directory -Force -Path $StagingUi | Out-Null
Copy-Item (Join-Path $OutUi "*") $StagingUi -Recurse -Force
Write-Host "UI copiada para staging: $StagingUi"

if ($InstallToGame -or $SkyrimPath) {
  $sk = if ($SkyrimPath) { $SkyrimPath } else { Resolve-SkyrimPath -Manual "" }
  if (-not $sk) { throw "SkyrimPath nao resolvido" }
  $gameUi = Join-Path $sk "Data\Platform\UI"
  New-Item -ItemType Directory -Force -Path $gameUi | Out-Null
  Copy-Item (Join-Path $OutUi "*") $gameUi -Recurse -Force
  Write-Host "UI instalada no jogo: $gameUi"
}

Write-Host "Build-SkyMpFront OK"
Get-ChildItem $OutUi -File | Select-Object Name, Length | Format-Table -AutoSize
exit 0
