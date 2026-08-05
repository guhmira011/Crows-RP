<#
.SYNOPSIS
  Smoke test local: valida servidor/cliente, inicia SKSE, coleta evidencias iniciais.
#>
[CmdletBinding()]
param(
  [string]$SkyrimPath = "",
  [int]$WaitSeconds = 45
)

$ErrorActionPreference = "Stop"
. "$PSScriptRoot\SkyMpClientCommon.ps1"

$RepoRoot = $script:RepoRoot
$reportLocalDir = Join-Path $RepoRoot "runtime\reports"
New-Item -ItemType Directory -Force -Path $reportLocalDir | Out-Null
$ts = Get-Date -Format "yyyyMMdd-HHmmss"
$localReport = Join-Path $reportLocalDir "local-client-connection-$ts.json"

function Fail([string]$m) { Write-Error $m; exit 1 }

Write-Host "=== Test-LocalSkyMpClient ==="

$statePath = Get-InstallStatePath
if (-not (Test-Path $statePath)) { Fail "Instale o cliente antes (Install-SkyMpClient.ps1)" }
$state = Get-Content $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
if ($state.status -ne "Installed") { Fail "Cliente status=$($state.status)" }

$sk = if ($SkyrimPath) { $SkyrimPath } else { $state.skyrimPath }

# Settings check
$settingsPath = Join-Path $sk "Data\Platform\Plugins\skymp5-client-settings.txt"
if (-not (Test-Path $settingsPath)) { Fail "settings ausente" }
$settingsRaw = Get-Content $settingsPath -Raw -Encoding UTF8
Write-Host "Client settings:`n$settingsRaw"
if ($settingsRaw -notmatch '127\.0\.0\.1' -or $settingsRaw -notmatch '7777') {
  Write-Host "AVISO: settings podem nao apontar para 127.0.0.1:7777"
}

$srv = Test-SkyMpServerRunning
if (-not $srv.Ok) {
  & "$PSScriptRoot\Start-SkyMpServer.ps1" -HostAddress "127.0.0.1" -Port 7777
  $srv = Test-SkyMpServerRunning
}
if (-not $srv.Ok) { Fail "Servidor indisponivel: $($srv.Reason)" }
Write-Host "Server PID=$($srv.Pid) UDP=$($srv.Udp7777) UI=$($srv.TcpUi3000)"

# Mark server log position
$stdout = Join-Path $RepoRoot "runtime\logs\skymp-server-stdout.log"
$stderr = Join-Path $RepoRoot "runtime\logs\skymp-server-stderr.log"
$stdoutBefore = if (Test-Path $stdout) { (Get-Item $stdout).Length } else { 0 }
$stderrBefore = if (Test-Path $stderr) { (Get-Item $stderr).Length } else { 0 }

& "$PSScriptRoot\Start-SkyMpClient.ps1" -SkyrimPath $sk -CaptureLogs
if ($LASTEXITCODE -ne 0) { Fail "Falha ao iniciar cliente" }

Write-Host "Aguardando ${WaitSeconds}s para geracao inicial de logs (interaja no jogo se necessario)..."
Start-Sleep -Seconds $WaitSeconds

& "$PSScriptRoot\Collect-SkyMpClientLogs.ps1"
$collectDir = Get-ChildItem (Join-Path $RepoRoot "runtime\logs\client") -Directory | Sort-Object Name -Descending | Select-Object -First 1

# Diff server logs
function Read-LogTail([string]$path, [int64]$from) {
  if (-not (Test-Path $path)) { return "" }
  $fs = [System.IO.File]::Open($path, 'Open', 'Read', 'ReadWrite')
  try {
    if ($from -gt $fs.Length) { $from = 0 }
    $fs.Seek($from, 'Begin') | Out-Null
    $sr = New-Object System.IO.StreamReader($fs)
    return $sr.ReadToEnd()
  } finally { $fs.Close() }
}

$stdoutDelta = Read-LogTail $stdout $stdoutBefore
$stderrDelta = Read-LogTail $stderr $stderrBefore

# Heuristicas alinhadas a docs/SKYMP_JOIN_FLOW.md (nao usar so userId= — falso positivo no Connect)
$level = "CLIENT_STARTED"
$evidence = @()
$combined = ($stdoutDelta + "`n" + $stderrDelta)
if ($combined -match '(?i)Connecting a user|ServerState::Connect|connectionAccepted') {
  $level = "CONNECTION_ATTEMPTED"
  $evidence += "server connect/login attempt markers"
}
if ($combined -match 'ServerState::Connect: assigning guid' -or $combined -match 'Connecting a user \d+ with ip') {
  $level = "CONNECTED"
  $evidence += "CONNECTED: guid assign / Connecting a user with ip"
}
if ($combined -match 'Creating character|Loading character|logged as') {
  $level = "JOIN_FLOW_STARTED"
  $evidence += "JOIN_FLOW: character create/load or logged as"
}
if (($combined -match 'Creating character [0-9a-fA-F]+' -or $combined -match 'Loading character [0-9a-fA-F]+') -and
    ($combined -match 'logged as')) {
  $level = "PLAYER_JOINED"
  $evidence += "PLAYER_JOINED: character create/load + logged as"
}
if ($combined -match 'No credentials found in gameData') {
  $evidence += "BLOCK: No credentials found in gameData"
}
if ($combined -match 'The server is in offline mode, the client is NOT') {
  $evidence += "BLOCK/WARN: offlineMode mismatch (session vs profileId)"
}

# Client logs heuristics
$clientHits = @()
if ($collectDir) {
  Get-ChildItem $collectDir.FullName -File -Filter *.log -ErrorAction SilentlyContinue | ForEach-Object {
    $t = Get-Content $_.FullName -Raw -ErrorAction SilentlyContinue
    if ($t -match '(?i)skymp|SkyrimPlatform|127\.0\.0\.1|7777|connect') {
      $clientHits += $_.Name
      if ($level -eq "CLIENT_STARTED") { $level = "CONNECTION_ATTEMPTED"; $evidence += "client log $($_.Name)" }
    }
  }
}

$result = [ordered]@{
  timestamp = (Get-Date).ToString("o")
  skyrimPath = $sk
  serverPid = $srv.Pid
  level = $level
  evidence = $evidence
  clientLogHits = $clientHits
  collectDir = $(if ($collectDir) { $collectDir.FullName } else { $null })
  serverStdoutDeltaLength = $stdoutDelta.Length
  serverStderrDeltaLength = $stderrDelta.Length
}
Write-Utf8NoBom $localReport ($result | ConvertTo-Json -Depth 6)

Write-Host ""
Write-Host "LEVEL: $level"
Write-Host "Local report: $localReport"
Write-Host "Revise docs/LOCAL_CLIENT_CONNECTION_TEST.md apos inspecionar logs."
exit 0
