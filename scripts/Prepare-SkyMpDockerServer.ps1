<#
.SYNOPSIS
  Prepara runtime/docker/skymp-server com artefatos portáveis + settings Docker.
  NÃO copia scam_native.node Windows (incompatível com o container Linux).
#>
[CmdletBinding()]
param(
  [string]$ServerDist = "",
  [string]$SkyrimDataPath = "C:\Program Files (x86)\Steam\steamapps\common\Skyrim Special Edition\Data"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
if (-not $ServerDist) {
  $ServerDist = Join-Path $RepoRoot "upstream\skymp\build\dist\server"
}
$Out = Join-Path $RepoRoot "runtime\docker\skymp-server"
$DockerTpl = Join-Path $RepoRoot "docker\skymp-auth"
$DockerServerTpl = Join-Path $RepoRoot "docker\skymp-server"

function Fail([string]$m) { Write-Error $m; exit 1 }

if (-not (Test-Path $ServerDist)) {
  Fail "Dist do servidor nao encontrado: $ServerDist. Compile com scripts/Build-SkyMp.ps1"
}
if (-not (Test-Path (Join-Path $SkyrimDataPath "Skyrim.esm"))) {
  Write-Warning "Skyrim.esm nao encontrado em $SkyrimDataPath — ajuste SKYRIM_DATA_PATH no .env"
}

New-Item -ItemType Directory -Force -Path $Out, (Join-Path $Out "data") | Out-Null

# JS / package (portavel)
$distBackSrc = Join-Path $ServerDist "dist_back"
$distBackDst = Join-Path $Out "dist_back"
if (Test-Path $distBackDst) { Remove-Item $distBackDst -Recurse -Force }
Copy-Item $distBackSrc $distBackDst -Recurse -Force
Copy-Item (Join-Path $ServerDist "package.json") (Join-Path $Out "package.json") -Force
if (Test-Path (Join-Path $ServerDist "yarn.lock")) {
  Copy-Item (Join-Path $ServerDist "yarn.lock") (Join-Path $Out "yarn.lock") -Force
}

# data (manifest etc.)
$dataSrc = Join-Path $ServerDist "data"
if (Test-Path $dataSrc) {
  Copy-Item "$dataSrc\*" (Join-Path $Out "data") -Recurse -Force -ErrorAction SilentlyContinue
}

# settings + run.sh + gamemode
Copy-Item (Join-Path $DockerServerTpl "server-settings.docker.json") (Join-Path $Out "server-settings.json") -Force
Copy-Item (Join-Path $DockerServerTpl "run.sh") (Join-Path $Out "run.sh") -Force
# LF line endings for run.sh
$runPath = Join-Path $Out "run.sh"
$run = [IO.File]::ReadAllText($runPath) -replace "`r`n", "`n" -replace "`r", "`n"
$utf8 = New-Object System.Text.UTF8Encoding $false
[IO.File]::WriteAllText($runPath, $run, $utf8)

Copy-Item (Join-Path $DockerServerTpl "gamemode.js") (Join-Path $Out "gamemode.js") -Force

# skymp-auth dist se existir
$authDist = Join-Path $RepoRoot "integration\skymp-auth\dist"
if (Test-Path (Join-Path $authDist "src\index.js")) {
  $authOut = Join-Path $Out "skymp-auth"
  New-Item -ItemType Directory -Force -Path $authOut | Out-Null
  Copy-Item "$authDist\*" $authOut -Recurse -Force
  # atualiza gamemode para attach
  $gm = @'
console.log("[skyrp] gamemode docker carregado");
try {
  // Caminho absoluto: SkyMP copia gamemode.js para /tmp e require relativo quebra
  const { attachSkyrimRpAuth } = require("/work/skymp-auth/src/index.js");
  if (typeof mp !== "undefined") {
    attachSkyrimRpAuth(mp);
    console.log("[skyrp] skymp-auth anexado");
  }
} catch (e) {
  console.warn("[skyrp] skymp-auth nao carregado:", e && e.message);
}
'@
  [IO.File]::WriteAllText((Join-Path $Out "gamemode.js"), ($gm -replace "`r`n", "`n"), $utf8)
}

# .env na raiz se nao existir
$envRoot = Join-Path $RepoRoot ".env"
$envExample = Join-Path $RepoRoot ".env.docker.example"
if (-not (Test-Path $envRoot) -and (Test-Path $envExample)) {
  Copy-Item $envExample $envRoot
  Write-Host "Criado .env a partir de .env.docker.example — edite GAME_SERVER_SERVICE_KEY"
}

# backend .env
$beEnv = Join-Path $RepoRoot "backend\SkyrimRP-Backend\.env"
$beEx = Join-Path $RepoRoot "backend\SkyrimRP-Backend\.env.example"
if (-not (Test-Path $beEnv) -and (Test-Path $beEx)) {
  Copy-Item $beEx $beEnv
}

$native = Join-Path $Out "scam_native.node"
if (-not (Test-Path $native)) {
  Write-Host ""
  Write-Host "ATENCAO: scam_native.node Linux ainda nao esta em:"
  Write-Host "  $native"
  Write-Host "Rode: .\scripts\Build-SkyMpServerLinuxDocker.ps1"
  Write-Host "(pode demorar bastante na primeira vez)"
} else {
  Write-Host "OK: scam_native.node presente"
}

Write-Host "Preparacao concluida: $Out"
Write-Host "Skyrim Data (mount): $SkyrimDataPath"
