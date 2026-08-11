#Requires -Version 5.1
<#
.SYNOPSIS
  Configura o IP/DNS público do host Crows-RP para Docker + launcher.

.EXAMPLE
  .\scripts\Set-PublicHost.ps1 -PublicHost 203.0.113.10
  .\scripts\Set-PublicHost.ps1 -PublicHost play.meudominio.com -GameServerId skyrp-local-1
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$PublicHost,
  [int]$GamePort = 4000,
  [string]$GameServerId = "skyrp-local-1",
  [string]$RepoRoot = ""
)

$ErrorActionPreference = "Stop"
if (-not $RepoRoot) { $RepoRoot = Split-Path -Parent $PSScriptRoot }
$PublicHost = $PublicHost.Trim()
if ([string]::IsNullOrWhiteSpace($PublicHost)) { throw "PublicHost vazio" }
if ($PublicHost -match '^\s*SEU_IP') { throw "Substitua SEU_IP_PUBLICO pelo IP/DNS real" }

$envPath = Join-Path $RepoRoot ".env"
$envExample = Join-Path $RepoRoot ".env.docker.example"
if (-not (Test-Path $envPath)) {
  if (Test-Path $envExample) {
    Copy-Item $envExample $envPath
    Write-Host "Criado .env a partir de .env.docker.example"
  } else {
    @"
GAME_SERVER_ID=$GameServerId
GAME_SERVER_ADDRESS=$PublicHost
GAME_SERVER_PORT=$GamePort
GAME_SERVER_SERVICE_KEY=change-me-game-server-service-key
SKYRIM_DATA_PATH=C:/Program Files (x86)/Steam/steamapps/common/Skyrim Special Edition/Data
"@ | Set-Content -Path $envPath -Encoding UTF8
  }
}

function Set-EnvKey([string]$file, [string]$key, [string]$value) {
  $lines = @(Get-Content $file -ErrorAction Stop)
  $found = $false
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match "^(\s*)#?\s*$key\s*=") {
      $lines[$i] = "$key=$value"
      $found = $true
      break
    }
  }
  if (-not $found) { $lines += "$key=$value" }
  Set-Content -Path $file -Value $lines -Encoding UTF8
}

Set-EnvKey $envPath "GAME_SERVER_ADDRESS" $PublicHost
Set-EnvKey $envPath "GAME_SERVER_PORT" "$GamePort"
Set-EnvKey $envPath "GAME_SERVER_ID" $GameServerId

$launcherDir = Join-Path $RepoRoot "SkyrimRPLauncher"
$hostJson = Join-Path $launcherDir "public-host.settings.json"
$payload = [ordered]@{
  serverAddress     = $PublicHost
  serverPort        = $GamePort
  apiBaseUrl        = "http://${PublicHost}:8080"
  updateSource      = "http://${PublicHost}:8090"
  clientPackageFeed = "http://${PublicHost}:8090/client"
  modlistFeed       = "http://${PublicHost}:8090/mods"
  gameServerId      = $GameServerId
}
$payload | ConvertTo-Json | Set-Content -Path $hostJson -Encoding UTF8
Write-Host "Wrote $hostJson"

$prodEnvExample = Join-Path $RepoRoot "deploy\env.production.example"
Write-Host ""
Write-Host "=== Host publico configurado: $PublicHost ==="
Write-Host "Docker (.env): GAME_SERVER_ADDRESS=$PublicHost"
Write-Host "Launcher JSON: $hostJson"
Write-Host ""
Write-Host "Checklist do amigo (host):"
Write-Host "  1. Liberar firewall: TCP 8080, 8090, 4001 + UDP 4000"
Write-Host "  2. docker compose --profile full up -d   (ou Start-DockerStack.ps1)"
Write-Host "  3. Rebuild/copiar launcher com public-host.settings.json ao lado do .exe"
Write-Host "  4. Clientes usam master http://${PublicHost}:8080 e jogo ${PublicHost}:$GamePort"
Write-Host ""
Write-Host "Settings manuais do cliente (se precisar):"
Write-Host (@{
  master = "http://${PublicHost}:8080"
  "server-ip" = $PublicHost
  "server-master-key" = $GameServerId
  "server-port" = $GamePort
  "server-info-ignore" = $true
} | ConvertTo-Json)
