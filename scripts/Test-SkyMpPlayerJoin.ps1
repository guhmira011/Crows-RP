<#
.SYNOPSIS
  Smoke test reproduzivel: CONNECTED → PLAYER_JOINED (evidencias em logs).
.NOTES
  Nao automatiza teclado/mouse. O utilizador carrega o jogo e completa race menu manualmente.
#>
[CmdletBinding()]
param(
  [string]$SkyrimPath = "",
  [int]$ManualWaitSeconds = 120,
  [switch]$SkipStartClient
)

$ErrorActionPreference = "Stop"
. "$PSScriptRoot\SkyMpClientCommon.ps1"

$RepoRoot = $script:RepoRoot
$reportDir = Join-Path $RepoRoot "runtime\reports"
$docsHint = "docs/PLAYER_JOIN_DIAGNOSTIC.md"
New-Item -ItemType Directory -Force -Path $reportDir | Out-Null
$ts = Get-Date -Format "yyyyMMdd-HHmmss"
$reportPath = Join-Path $reportDir "player-join-test-$ts.json"
$logMark = Get-Date

function Fail([string]$m) { Write-Error $m; exit 1 }

function Read-LogTail([string]$path, [int64]$from) {
  if (-not (Test-Path $path)) { return "" }
  $fs = [System.IO.File]::Open($path, 'Open', 'Read', 'ReadWrite')
  try {
    if ($from -gt $fs.Length) { $from = 0 }
    [void]$fs.Seek($from, 'Begin')
    $sr = New-Object System.IO.StreamReader($fs)
    return $sr.ReadToEnd()
  } finally { $fs.Close() }
}

function Classify-JoinEvidence([string]$serverDelta, [string]$clientBlob) {
  $level = "FAILED"
  $evidence = New-Object System.Collections.Generic.List[string]
  $all = "$serverDelta`n$clientBlob"

  if ($all -match '(?i)skse|SkyrimPlatform|Loading plugin') {
    $level = "CLIENT_STARTED"
    $evidence.Add("Client/SKSE activity detected")
  }
  if ($serverDelta -match 'ServerState::Connect' -or $serverDelta -match 'Connecting a user') {
    $level = "CONNECTION_ATTEMPTED"
    $evidence.Add("Server saw connect / Connecting a user")
  }
  if ($serverDelta -match 'ServerState::Connect: assigning guid' -or $serverDelta -match 'Connecting a user \d+ with ip') {
    $level = "CONNECTED"
    $evidence.Add("CONNECTED markers present")
  }
  if ($serverDelta -match 'Creating character|Loading character|spawnAllowed|logged as') {
    $level = "JOIN_FLOW_STARTED"
    $evidence.Add("Join flow markers: character create/load or logged as")
  }
  if ($serverDelta -match 'Creating character [0-9a-fA-F]+' -or $serverDelta -match 'Loading character [0-9a-fA-F]+') {
    if ($serverDelta -match 'logged as') {
      $level = "PLAYER_JOINED"
      $evidence.Add("PLAYER_JOINED: character create/load + logged as")
    }
  }
  if ($serverDelta -match '(?i)No credentials found in gameData') {
    $evidence.Add("BLOCK: No credentials found in gameData")
    if ($level -eq "CONNECTED") { $level = "FAILED" }
  }
  if ($serverDelta -match 'The server is in offline mode, the client is NOT') {
    $evidence.Add("WARN: offlineMode mismatch (session without profileId path)")
  }
  if ($clientBlob -match 'DirectoryMonitor\(Data/Platform/PluginsDev\) failed') {
    $evidence.Add("WARN: PluginsDev DirectoryMonitor failed")
  }
  # Evidencias cliente (printConsole/logTrace) — reforcam PLAYER_JOINED mas nao sao obrigatorias sozinhas
  $clientJoinHints = @(
    'Logging in offline mode',
    'Handle connection accepted',
    'Create actor',
    'Using moveRefrToPosition to spawn player',
    'loading game in world/cell',
    'Received createActorMessage for self',
    'Spawning'
  )
  foreach ($hint in $clientJoinHints) {
    if ($clientBlob -match [regex]::Escape($hint)) {
      $evidence.Add("CLIENT: $hint")
      if ($level -eq "CONNECTED" -or $level -eq "JOIN_FLOW_STARTED") {
        # cliente processou join; so promove a PLAYER_JOINED se servidor ja confirmou character
        if ($serverDelta -match 'Creating character|Loading character') {
          $level = "PLAYER_JOINED"
          $evidence.Add("PLAYER_JOINED: client spawn hint + server character")
        }
      }
    }
  }
  return [pscustomobject]@{ Level = $level; Evidence = $evidence.ToArray() }
}

Write-Host "=== Test-SkyMpPlayerJoin ==="
Write-Host "Manual steps: load game world, complete SkyMP race menu if shown. Wait=${ManualWaitSeconds}s"

$statePath = Get-InstallStatePath
if (-not (Test-Path $statePath)) { Fail "client-install-state.json ausente - rode Install-SkyMpClient.ps1" }
$state = Get-Content $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
if ($state.status -ne "Installed") { Fail "Cliente status=$($state.status)" }

$sk = if ($SkyrimPath) { $SkyrimPath } else { $state.skyrimPath }
$settingsPath = Join-Path $sk "Data\Platform\Plugins\skymp5-client-settings.txt"
if (-not (Test-Path $settingsPath)) { Fail "settings ausente: $settingsPath" }
$settingsRaw = Get-Content $settingsPath -Raw -Encoding UTF8
Write-Host "Settings:`n$settingsRaw"

$pluginsDev = Join-Path $sk "Data\Platform\PluginsDev"
if (-not (Test-Path $pluginsDev)) {
  Write-Host "AVISO: PluginsDev ausente - criando pasta vazia (DirectoryMonitor)."
  New-Item -ItemType Directory -Force -Path $pluginsDev | Out-Null
}

$srv = Test-SkyMpServerRunning
if (-not $srv.Ok) {
  & "$PSScriptRoot\Start-SkyMpServer.ps1" -HostAddress "127.0.0.1" -Port 7777
  $srv = Test-SkyMpServerRunning
}
if (-not $srv.Ok) { Fail "Servidor indisponivel: $($srv.Reason)" }
Write-Host "Server OK PID=$($srv.Pid)"

$stdout = Join-Path $RepoRoot "runtime\logs\skymp-server-stdout.log"
$stderr = Join-Path $RepoRoot "runtime\logs\skymp-server-stderr.log"
$stdoutBefore = if (Test-Path $stdout) { (Get-Item $stdout).Length } else { 0 }
$stderrBefore = if (Test-Path $stderr) { (Get-Item $stderr).Length } else { 0 }

if (-not $SkipStartClient) {
  & "$PSScriptRoot\Start-SkyMpClient.ps1" -SkyrimPath $sk -CaptureLogs
  if ($LASTEXITCODE -ne 0) { Fail "Falha Start-SkyMpClient" }
} else {
  Write-Host "SkipStartClient: usando cliente ja em execucao"
}

Write-Host "Aguardando interacao manual (${ManualWaitSeconds}s)..."
Start-Sleep -Seconds $ManualWaitSeconds

& "$PSScriptRoot\Collect-SkyMpClientLogs.ps1" -Since $logMark
$collectDir = Get-ChildItem (Join-Path $RepoRoot "runtime\logs\client") -Directory -ErrorAction SilentlyContinue |
  Sort-Object Name -Descending | Select-Object -First 1

$stdoutDelta = Read-LogTail $stdout $stdoutBefore
$stderrDelta = Read-LogTail $stderr $stderrBefore
$clientBlob = ""
if ($collectDir) {
  Get-ChildItem $collectDir.FullName -File -Filter "*skyrim-platform*" -ErrorAction SilentlyContinue | ForEach-Object {
    $clientBlob += "`n" + (Get-Content $_.FullName -Raw -ErrorAction SilentlyContinue)
  }
  Get-ChildItem $collectDir.FullName -File -Filter "*skse64.log" -ErrorAction SilentlyContinue | ForEach-Object {
    $clientBlob += "`n" + (Get-Content $_.FullName -Raw -ErrorAction SilentlyContinue)
  }
}

$cls = Classify-JoinEvidence -serverDelta ($stdoutDelta + "`n" + $stderrDelta) -clientBlob $clientBlob

$result = [ordered]@{
  at = (Get-Date).ToString('o')
  level = $cls.Level
  evidence = $cls.Evidence
  serverPid = $srv.Pid
  skyrimPath = $sk
  collectDir = $(if ($collectDir) { $collectDir.FullName } else { $null })
  serverStdoutDeltaExcerpt = $(if ($stdoutDelta.Length -gt 4000) { $stdoutDelta.Substring(0, 4000) } else { $stdoutDelta })
  docs = @("docs/SKYMP_JOIN_FLOW.md", $docsHint)
}

$utf8 = New-Object System.Text.UTF8Encoding $false
[System.IO.File]::WriteAllText($reportPath, ($result | ConvertTo-Json -Depth 6), $utf8)

Write-Host ""
Write-Host "RESULTADO: $($cls.Level)"
$cls.Evidence | ForEach-Object { Write-Host "  - $_" }
Write-Host "Relatorio: $reportPath"
Write-Host "Ver tambem: $docsHint"

if ($cls.Level -eq "PLAYER_JOINED") { exit 0 }
if ($cls.Level -in @("JOIN_FLOW_STARTED", "CONNECTED", "CONNECTION_ATTEMPTED", "CLIENT_STARTED")) { exit 2 }
exit 1
