<#
.SYNOPSIS
  Inicia o servidor SkyMP a partir dos artefatos em build/dist/server.

.PARAMETER HostAddress
  Preferência de bind documentada (127.0.0.1). O servidor oficial usa `port` em server-settings.json;
  bind de host do game protocol pode não ser configurável - ver docs.

.PARAMETER Port
  Porta a gravar em server-settings.json antes de iniciar.

.PARAMETER ConfigPath
  Caminho alternativo de server-settings.json (copiado para o dist se informado).

.PARAMETER ServerDist
  Pasta dist do servidor. Default: upstream/skymp/build/dist/server
#>
[CmdletBinding()]
param(
  [string]$HostAddress = "127.0.0.1",
  [int]$Port = 0,
  [string]$ConfigPath = "",
  [string]$ServerDist = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
if (-not $ServerDist) {
  $ServerDist = Join-Path $RepoRoot "upstream\skymp\build\dist\server"
}
$RuntimeServer = Join-Path $RepoRoot "runtime\server"
$RuntimeLogs = Join-Path $RepoRoot "runtime\logs"
$PidFile = Join-Path $RuntimeServer "skymp-server.pid"
$StdoutLog = Join-Path $RuntimeLogs "skymp-server-stdout.log"
$StderrLog = Join-Path $RuntimeLogs "skymp-server-stderr.log"

New-Item -ItemType Directory -Force -Path $RuntimeServer, $RuntimeLogs, (Join-Path $RepoRoot "runtime\config") | Out-Null

function Fail([string]$m) { Write-Error $m; exit 1 }

if (-not (Test-Path $ServerDist)) {
  Fail "Pasta do servidor não encontrada: $ServerDist. Compile antes (scripts/Build-SkyMp.ps1)."
}

$entryJs = Join-Path $ServerDist "dist_back\skymp5-server.js"
$native = Join-Path $ServerDist "scam_native.node"
$settings = Join-Path $ServerDist "server-settings.json"
$packageJson = Join-Path $ServerDist "package.json"

if (-not (Test-Path $entryJs)) { Fail "Obrigatório ausente: $entryJs" }
if (-not (Test-Path $native)) { Fail "Obrigatório ausente: $native (addon nativo)" }
if (-not (Test-Path $packageJson)) { Fail "Obrigatorio ausente: $packageJson" }

# dataDir exigido para manifest.json
$dataDir = Join-Path $ServerDist "data"
New-Item -ItemType Directory -Force -Path $dataDir | Out-Null

if ($ConfigPath) {
  if (-not (Test-Path $ConfigPath)) { Fail "ConfigPath inválido: $ConfigPath" }
  Copy-Item $ConfigPath $settings -Force
}

if (-not (Test-Path $settings)) {
  Fail "server-settings.json ausente em $ServerDist"
}

# Ajustar porta se pedida (UTF-8 sem BOM - Node JSON.parse falha com BOM)
function Write-Utf8NoBom([string]$Path, [string]$Content) {
  $enc = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText($Path, $Content, $enc)
}

$cfg = Get-Content $settings -Raw -Encoding UTF8 | ConvertFrom-Json
if ($Port -gt 0) {
  $cfg.port = $Port
  Write-Utf8NoBom $settings ($cfg | ConvertTo-Json -Depth 20)
}
$effectivePort = if ($cfg.port) { [int]$cfg.port } else { 7777 }

# Garantir node_modules no dist (yarn install local do server)
Push-Location $ServerDist
try {
  if (-not (Test-Path "node_modules")) {
    Write-Host "Instalando dependências Node do servidor (yarn)..."
    yarn install --frozen-lockfile
    if ($LASTEXITCODE -ne 0) {
      yarn install
    }
  }
}
finally { Pop-Location }

# Evitar conflito com o stack Docker público (porta UDP do jogo)
try {
  $dockerSky = docker ps --filter "name=skyrp-skymp-server" --format "{{.Names}}" 2>$null
  if ($dockerSky) {
    Fail @"
SkyMP Docker já está em execução ($dockerSky) e publica a porta do jogo.
Não inicie o servidor Node local em paralelo — isso impede outros jogadores de conectar.

Para o stack público: docker compose -f docker-compose.yml --profile full up -d
Para parar o Docker e usar só o Node local: docker compose -f docker-compose.yml --profile full stop skymp-server
"@
  }
} catch {
  # docker ausente / inacessível — segue com Node local
}

# Encerrar instância anterior gerenciada por nós
if (Test-Path $PidFile) {
  & (Join-Path $PSScriptRoot "Stop-SkyMpServer.ps1")
}

Write-Host "Iniciando servidor..."
Write-Host "  WorkDir : $ServerDist"
Write-Host "  Command : node dist_back/skymp5-server.js"
Write-Host "  PrefHost: $HostAddress (preferência local; bind real depende do runtime)"
Write-Host "  Port    : $effectivePort"

$p = Start-Process -FilePath "node" `
  -ArgumentList @("dist_back/skymp5-server.js") `
  -WorkingDirectory $ServerDist `
  -RedirectStandardOutput $StdoutLog `
  -RedirectStandardError $StderrLog `
  -PassThru `
  -WindowStyle Hidden

$p.Id | Set-Content $PidFile -Encoding ASCII
# Guardar metadados para Stop validar o executável
@{
  Pid = $p.Id
  ProcessName = $p.ProcessName
  StartTime = $p.StartTime.ToString("o")
  WorkDir = $ServerDist
  Entry = "dist_back/skymp5-server.js"
  Port = $effectivePort
  HostAddress = $HostAddress
} | ConvertTo-Json | Set-Content (Join-Path $RuntimeServer "skymp-server.meta.json") -Encoding UTF8

Start-Sleep -Seconds 2
if ($p.HasExited) {
  Write-Host "Servidor encerrou imediatamente. Exit=$($p.ExitCode)"
  Write-Host "--- stderr ---"
  if (Test-Path $StderrLog) { Get-Content $StderrLog -Tail 40 }
  Write-Host "--- stdout ---"
  if (Test-Path $StdoutLog) { Get-Content $StdoutLog -Tail 40 }
  Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
  exit 1
}

Write-Host "PID: $($p.Id)"
Write-Host "Stdout: $StdoutLog"
Write-Host "Stderr: $StderrLog"
Write-Host "Meta: $RuntimeServer\skymp-server.meta.json"

# TCP probe
$tcpOk = $false
try {
  $client = New-Object System.Net.Sockets.TcpClient
  $iar = $client.BeginConnect("127.0.0.1", $effectivePort, $null, $null)
  $ok = $iar.AsyncWaitHandle.WaitOne(2500, $false)
  if ($ok -and $client.Connected) { $tcpOk = $true }
  $client.Close()
} catch {}

Write-Host ""
Write-Host "Processo: ativo"
Write-Host "PID: $($p.Id)"
Write-Host "Bind preferido: $HostAddress"
Write-Host "Porta: $effectivePort"
Write-Host ("TCP 7777/game: " + $(if ($tcpOk) { "acessivel" } else { "nao acessivel (game port e UDP)" }))
Write-Host "Protocolo SkyMP: ainda nao validado"
exit 0
