<#
.SYNOPSIS
  Sobe o stack Docker completo (postgres, redis, backend, skymp-server).
  Launcher permanece fora do Docker.
#>
[CmdletBinding()]
param(
  [switch]$Build,
  [switch]$Detach,
  [string]$SkyrimDataPath = "C:\Program Files (x86)\Steam\steamapps\common\Skyrim Special Edition\Data"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

function Fail([string]$m) { Write-Error $m; exit 1 }

& (Join-Path $PSScriptRoot "Prepare-SkyMpDockerServer.ps1") -SkyrimDataPath $SkyrimDataPath

$native = Join-Path $RepoRoot "runtime\docker\skymp-server\scam_native.node"
if (-not (Test-Path $native)) {
  Fail "scam_native.node Linux ausente. Rode primeiro: .\scripts\Build-SkyMpServerLinuxDocker.ps1"
}

# Garante .env
$envFile = Join-Path $RepoRoot ".env"
if (-not (Test-Path $envFile)) {
  Copy-Item (Join-Path $RepoRoot ".env.docker.example") $envFile
}

$beEnv = Join-Path $RepoRoot "backend\SkyrimRP-Backend\.env"
if (-not (Test-Path $beEnv)) {
  Copy-Item (Join-Path $RepoRoot "backend\SkyrimRP-Backend\.env.example") $beEnv
}

$env:SKYRIM_DATA_PATH = $SkyrimDataPath

# Sincroniza service key do .env raiz para o backend se necessario
$rootEnv = Get-Content $envFile -Raw
if ($rootEnv -match 'GAME_SERVER_SERVICE_KEY=(.+)') {
  $key = $Matches[1].Trim()
  $be = Get-Content $beEnv -Raw
  if ($be -notmatch [regex]::Escape($key)) {
    $be2 = $be -replace 'GAME_SERVER_SERVICE_KEY=.*', "GAME_SERVER_SERVICE_KEY=$key"
    Set-Content -Path $beEnv -Value $be2 -Encoding UTF8
  }
}

# Força docker-compose.yml (local/Windows). Evita compose.yml de produção
# (secrets /opt) quando ambos existem na raiz.
$args = @(
  "compose",
  "-f", "docker-compose.yml",
  "--env-file", ".env",
  "--profile", "full",
  "up"
)
if ($Build) { $args += "--build" }
if ($Detach) { $args += "-d" }

Write-Host "docker $($args -join ' ')"
Write-Host "API:   http://127.0.0.1:8080  (público: http://152.243.189.244:8080)"
Write-Host "SkyMP: UDP 4000 / UI TCP 4001  (público: 152.243.189.244)"
Write-Host "Feed:  http://152.243.189.244:8090 (se o update-feed estiver no ar)"
Write-Host "Launcher: ProductionEndpoints (152.243.189.244) — não use 127.0.0.1 para outros jogadores"
Write-Host "Importante: NÃO rode Start-SkyMpServer.ps1 enquanto o container skymp-server estiver up"
& docker @args
