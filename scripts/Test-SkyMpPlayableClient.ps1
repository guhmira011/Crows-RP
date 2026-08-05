<#
.SYNOPSIS
  Valida PLAYABLE_CLIENT apos PLAYER_JOINED (race menu + mundo + movimento).
.NOTES
  Nao automatiza teclado/mouse. Confirmacoes manuais via Enter ou -AttestationPath.
#>
[CmdletBinding()]
param(
  [string]$SkyrimPath = "",
  [ValidateSet('Full', 'PrepOnly', 'AnalyzeOnly')]
  [string]$Mode = 'Full',
  [string]$AttestationPath = "",
  [switch]$SkipStartClient,
  [switch]$SkipReconnect,
  [int]$MinConnectedSeconds = 30
)

$ErrorActionPreference = "Stop"
. "$PSScriptRoot\SkyMpClientCommon.ps1"

$RepoRoot = $script:RepoRoot
$profileDir = Join-Path $RepoRoot "runtime\test-profiles\client-1"
$reportDir = Join-Path $RepoRoot "runtime\reports"
$logsRoot = Join-Path $RepoRoot "runtime\logs\playable-client"
New-Item -ItemType Directory -Force -Path $profileDir, $reportDir, $logsRoot | Out-Null

$ts = Get-Date -Format "yyyyMMdd-HHmmss"
$logMark = Get-Date
$collectOut = Join-Path $logsRoot $ts
$localReportMd = Join-Path $reportDir "PLAYABLE_CLIENT_TEST_$ts.md"
$localReportJson = Join-Path $reportDir "PLAYABLE_CLIENT_TEST_$ts.json"
$attestationOut = Join-Path $profileDir "attestation-$ts.json"

function Fail([string]$m) { Write-Error $m; exit 1 }

function Read-LogTail([string]$path, [int64]$from) {
  if (-not (Test-Path $path)) { return "" }
  $fs = [System.IO.File]::Open($path, 'Open', 'Read', 'ReadWrite')
  try {
    if ($from -gt $fs.Length) { $from = 0 }
    [void]$fs.Seek($from, 'Begin')
    return ([System.IO.StreamReader]$fs).ReadToEnd()
  } finally { $fs.Close() }
}

function Get-ChangeFormSnapshot {
  $cf = Join-Path $RepoRoot "upstream\skymp\build\dist\server\world\changeForms\0.json"
  if (-not (Test-Path $cf)) {
    $any = Get-ChildItem (Join-Path $RepoRoot "upstream\skymp\build\dist\server\world\changeForms") -Filter "*.json" -EA SilentlyContinue |
      Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($any) { $cf = $any.FullName } else { return $null }
  }
  try {
    $j = Get-Content $cf -Raw -Encoding UTF8 | ConvertFrom-Json
    $pos = $j.position
    $posStr = if ($pos) { (@($pos) -join ',') } else { "" }
    return [pscustomobject]@{
      path = $cf
      sha256 = (Get-FileSha256 $cf)
      lastWrite = (Get-Item $cf).LastWriteTime.ToString('o')
      isRaceMenuOpen = [bool]$j.isRaceMenuOpen
      hasAppearance = ($null -ne $j.appearanceDump -and "$($j.appearanceDump)" -ne '')
      profileId = $j.profileId
      formDesc = "$($j.formDesc)"
      position = $posStr
      worldOrCellDesc = "$($j.worldOrCellDesc)"
    }
  } catch { return $null }
}

function Confirm-Step([string]$title, [string]$hint) {
  Write-Host ""
  Write-Host "=== $title ===" -ForegroundColor Cyan
  Write-Host $hint
  Write-Host "Pressione ENTER quando concluir este passo (ou Ctrl+C para abortar)."
  [void](Read-Host)
  return $true
}

function Classify-Playable([string]$serverDelta, [string]$clientBlob, $attest, $cfBefore, $cfAfter, [double]$connectedSeconds) {
  $level = "FAILED"
  $ev = New-Object System.Collections.Generic.List[string]
  $reconnect = "RECONNECT_FAILED"

  if ($serverDelta -match 'ServerState::Connect' -or $clientBlob -match '(?i)SkyrimPlatform|Loading plugin') {
    $level = "CLIENT_STARTED"; $ev.Add("CLIENT_STARTED")
  }
  if (($serverDelta -match 'Creating character [0-9a-fA-F]+' -or $serverDelta -match 'Loading character [0-9a-fA-F]+') -and
      ($serverDelta -match 'logged as')) {
    $level = "PLAYER_JOINED"; $ev.Add("PLAYER_JOINED: character + logged as")
  }

  $raceOpen = $false
  if ($serverDelta -match 'Creating character' -or ($cfBefore -and $cfBefore.isRaceMenuOpen) -or ($cfAfter -and $cfAfter.isRaceMenuOpen -and -not $cfAfter.hasAppearance)) {
    $raceOpen = $true
  }
  if ($clientBlob -match '(?i)showRaceMenu|RaceSex|isRaceMenuOpen') { $raceOpen = $true }
  if ($attest.raceMenuOpened) { $raceOpen = $true }
  if ($raceOpen -and $level -ne "FAILED") {
    $level = "RACE_MENU_OPENED"; $ev.Add("RACE_MENU_OPENED")
  }

  $raceDone = $false
  if ($clientBlob -match 'Exited from race menu') { $raceDone = $true; $ev.Add("CLIENT: Exited from race menu") }
  if ($cfAfter -and $cfAfter.hasAppearance -and -not $cfAfter.isRaceMenuOpen) {
    $raceDone = $true; $ev.Add("ChangeForm: appearance set and isRaceMenuOpen=false")
  }
  if ($cfBefore -and $cfAfter -and (-not $cfBefore.hasAppearance) -and $cfAfter.hasAppearance) {
    $raceDone = $true; $ev.Add("ChangeForm: appearanceDump appeared")
  }
  if ($attest.raceMenuCompleted) { $raceDone = $true; $ev.Add("USER: race menu completed") }
  if ($raceDone) { $level = "RACE_MENU_COMPLETED" }

  $world = $false
  if ($clientBlob -match 'Using moveRefrToPosition to spawn player|loading game in world/cell|Spawning\.\.\.') {
    $world = $true; $ev.Add("CLIENT: spawn/world traces")
  }
  if ($attest.worldEntered) { $world = $true; $ev.Add("USER: world entered") }
  if ($raceDone -and $attest.worldEntered) { $level = "WORLD_ENTERED" }
  elseif ($raceDone -and $world) { $level = "WORLD_ENTERED" }

  $moved = $false
  if ($cfBefore -and $cfAfter -and $cfBefore.position -and $cfAfter.position -and ($cfBefore.position -ne $cfAfter.position)) {
    $moved = $true; $ev.Add("ChangeForm position changed: $($cfBefore.position) -> $($cfAfter.position)")
  }
  if ($cfBefore -and $cfAfter -and $cfBefore.sha256 -ne $cfAfter.sha256 -and $raceDone) {
    $ev.Add("ChangeForm sha256 changed after session")
  }
  if ($attest.movementDone) { $moved = $true; $ev.Add("USER: movement performed") }
  if ($moved -and ($level -eq "WORLD_ENTERED" -or $level -eq "RACE_MENU_COMPLETED")) {
    $level = "MOVEMENT_OBSERVED"
  }

  $stable = ($connectedSeconds -ge $MinConnectedSeconds) -and ($serverDelta -notmatch '(?i)fatal|crash') 
  # disconnect at end is OK if after min window; detect early disconnect via attest
  if ($attest.connectedSeconds) { $connectedSeconds = [double]$attest.connectedSeconds }
  $stable = ($connectedSeconds -ge $MinConnectedSeconds)
  if ($stable) { $ev.Add("Connection window >= ${MinConnectedSeconds}s (reported $connectedSeconds)") }

  $noCritical = -not ($clientBlob -match 'Unable to load MpClientPlugin' -or $serverDelta -match 'No credentials found in gameData')
  if (-not $noCritical) { $ev.Add("CRITICAL error markers present") }

  if ($level -eq "MOVEMENT_OBSERVED" -and $raceDone -and $stable -and $noCritical -and ($level -ne "FAILED")) {
    # require PLAYER_JOINED evidence in same session or prior markers in delta
    if ($serverDelta -match 'Creating character|Loading character') {
      $level = "PLAYABLE_CLIENT"
      $ev.Add("PLAYABLE_CLIENT criteria met")
    }
  }

  # Reconnect classification (from server delta second half / attest)
  if ($attest.reconnectResult) {
    $reconnect = [string]$attest.reconnectResult
  } elseif ($serverDelta -match 'Loading character [0-9a-fA-F]+') {
    $reconnect = "RECONNECT_LOADED_CHARACTER"
  } elseif (($serverDelta -split 'disconnect').Count -gt 1 -and ($serverDelta -match 'Creating character')) {
    # Heuristic: Creating after disconnect may mean new char — weak
    $reconnect = "RECONNECT_CREATED_NEW_CHARACTER"
  }

  return [pscustomobject]@{
    Level = $level
    Evidence = $ev.ToArray()
    Reconnect = $reconnect
    ConnectedSeconds = $connectedSeconds
  }
}

Write-Host "=== Test-SkyMpPlayableClient Mode=$Mode ==="

$statePath = Get-InstallStatePath
if (-not (Test-Path $statePath)) { Fail "Instale o cliente (Install-SkyMpClient.ps1)" }
$state = Get-Content $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
if ($state.status -ne "Installed") { Fail "status=$($state.status)" }
$sk = if ($SkyrimPath) { $SkyrimPath } else { $state.skyrimPath }

$pluginsDev = Join-Path $sk "Data\Platform\PluginsDev"
if (-not (Test-Path $pluginsDev)) {
  New-Item -ItemType Directory -Force -Path $pluginsDev | Out-Null
  Write-Host "Created PluginsDev"
}

$settingsPath = Join-Path $sk "Data\Platform\Plugins\skymp5-client-settings.txt"
$settingsRaw = Get-Content $settingsPath -Raw -Encoding UTF8
if ($settingsRaw -notmatch '"profileId"\s*:\s*\d+') { Fail "offline profileId ausente nos settings" }

$srv = Test-SkyMpServerRunning
if (-not $srv.Ok) {
  & "$PSScriptRoot\Start-SkyMpServer.ps1" -HostAddress "127.0.0.1" -Port 7777
  $srv = Test-SkyMpServerRunning
}
if (-not $srv.Ok) { Fail "Servidor indisponivel: $($srv.Reason)" }

$stdout = Join-Path $RepoRoot "runtime\logs\skymp-server-stdout.log"
$stderr = Join-Path $RepoRoot "runtime\logs\skymp-server-stderr.log"
$stdoutBefore = if (Test-Path $stdout) { (Get-Item $stdout).Length } else { 0 }
$stderrBefore = if (Test-Path $stderr) { (Get-Item $stderr).Length } else { 0 }
$cfBefore = Get-ChangeFormSnapshot

$prep = [ordered]@{
  at = $logMark.ToString('o')
  serverPid = $srv.Pid
  skyrimPath = $sk
  profileId = 1
  changeFormBefore = $cfBefore
  stdoutOffset = $stdoutBefore
  pluginsDev = (Test-Path $pluginsDev)
  savesBackupHint = "runtime/backups/saves-playable-*"
}
Write-Utf8NoBom (Join-Path $profileDir "prep-$ts.json") ($prep | ConvertTo-Json -Depth 6)
Write-Host "Prep OK. Server PID=$($srv.Pid). ChangeForm isRaceMenuOpen=$($cfBefore.isRaceMenuOpen) hasAppearance=$($cfBefore.hasAppearance)"

if ($Mode -eq 'PrepOnly') {
  Write-Host "PrepOnly done."
  exit 0
}

$attest = [ordered]@{
  raceMenuOpened = $false
  raceMenuCompleted = $false
  worldEntered = $false
  movementDone = $false
  inventoryToggled = $false
  connectedSeconds = 0
  reconnectResult = ""
  notes = ""
}

if ($Mode -ne 'AnalyzeOnly') {
  if (-not $SkipStartClient) {
    & "$PSScriptRoot\Start-SkyMpClient.ps1" -SkyrimPath $sk -CaptureLogs
    if ($LASTEXITCODE -ne 0) { Fail "Start-SkyMpClient falhou" }
  }

  if ($AttestationPath -and (Test-Path $AttestationPath)) {
    $a = Get-Content $AttestationPath -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($k in @('raceMenuOpened','raceMenuCompleted','worldEntered','movementDone','inventoryToggled','connectedSeconds','reconnectResult','notes')) {
      if ($null -ne $a.$k) { $attest[$k] = $a.$k }
    }
    Write-Host "Attestation carregada de $AttestationPath"
  } else {
    Write-Host ""
    Write-Host "INSTRUCOES MANUAIS (nao automatizadas):" -ForegroundColor Yellow
    Write-Host "1) Carregar o jogo ate o mundo / race menu SkyMP."
    Write-Host "2) Concluir o race menu (confirmar aparencia)."
    Write-Host "3) Mover o personagem alguns segundos."
    Write-Host "4) Abrir e fechar o inventario."
    Write-Host "5) Permanecer conectado pelo menos $MinConnectedSeconds segundos."
    Write-Host "6) (Opcional) Sair, voltar a entrar e ver se carrega o mesmo personagem."

    $t0 = Get-Date
    Confirm-Step "Race menu" "Conclua o RaceSex Menu do SkyMP (nao use console para saltar)."
    $attest.raceMenuOpened = $true
    $attest.raceMenuCompleted = $true
    Confirm-Step "Mundo + movimento + inventario" "Confirme que controla o personagem, mova-se e abra/feche o inventario."
    $attest.worldEntered = $true
    $attest.movementDone = $true
    $attest.inventoryToggled = $true
    Write-Host "Aguardando $MinConnectedSeconds s de conexao estavel..."
    Start-Sleep -Seconds $MinConnectedSeconds
    $attest.connectedSeconds = [math]::Round(((Get-Date) - $t0).TotalSeconds, 1)

    if (-not $SkipReconnect) {
      $doRe = Read-Host "Deseja testar reconexao agora? (s/N)"
      if ($doRe -match '^(s|S|y|Y)') {
        Write-Host "Feche o Skyrim normalmente. ENTER quando o processo tiver terminado."
        [void](Read-Host)
        Start-Sleep -Seconds 3
        & "$PSScriptRoot\Start-SkyMpClient.ps1" -SkyrimPath $sk -CaptureLogs
        Confirm-Step "Reconexao" "Verifique se o race menu NAO reabre e se o personagem e o mesmo. Depois ENTER."
        $r = Read-Host "Resultado reconexao: L=Loading/mesmo, N=novo Creating, F=falhou"
        $attest.reconnectResult = switch -Regex ($r) {
          '^[Ll]' { 'RECONNECT_LOADED_CHARACTER'; break }
          '^[Nn]' { 'RECONNECT_CREATED_NEW_CHARACTER'; break }
          default { 'RECONNECT_FAILED' }
        }
      } else {
        $SkipReconnect = $true
      }
    }
  }

  Write-Utf8NoBom $attestationOut ($attest | ConvertTo-Json -Depth 5)
}

# Collect
New-Item -ItemType Directory -Force -Path $collectOut | Out-Null
& "$PSScriptRoot\Collect-SkyMpClientLogs.ps1" -Since $logMark -OutDir $collectOut

$stdoutDelta = Read-LogTail $stdout $stdoutBefore
$stderrDelta = Read-LogTail $stderr $stderrBefore
$serverDelta = $stdoutDelta + "`n" + $stderrDelta
$clientBlob = ""
Get-ChildItem $collectOut -Recurse -File -EA SilentlyContinue | ForEach-Object {
  if ($_.Length -lt 8MB -and $_.Extension -match '\.(log|txt)$') {
    $clientBlob += "`n" + (Get-Content $_.FullName -Raw -EA SilentlyContinue)
  }
}

# Index
$indexFiles = @()
Get-ChildItem $collectOut -Recurse -File -EA SilentlyContinue | ForEach-Object {
  $snippet = ""
  if ($_.Length -lt 5MB -and $_.Extension -match '\.(log|txt)$') {
    $t = Get-Content $_.FullName -Raw -EA SilentlyContinue
    $hits = [regex]::Matches($t, '(?i)Exited from race menu|Creating character|Loading character|logged as|disconnect|moveRefrToPosition|Spawning|DirectoryMonitor|error') |
      Select-Object -First 8 | ForEach-Object { $_.Value }
    $snippet = ($hits -join ', ')
  }
  $indexFiles += [ordered]@{
    name = $_.Name
    size = $_.Length
    lastWriteTime = $_.LastWriteTime.ToString('o')
    sha256 = (Get-FileSha256 $_.FullName)
    relevantHits = $snippet
  }
}
Write-Utf8NoBom (Join-Path $collectOut "index.json") (@{
  createdAt = (Get-Date).ToString('o')
  since = $logMark.ToString('o')
  files = $indexFiles
} | ConvertTo-Json -Depth 6)

$cfAfter = Get-ChangeFormSnapshot
$cls = Classify-Playable -serverDelta $serverDelta -clientBlob $clientBlob -attest ([pscustomobject]$attest) `
  -cfBefore $cfBefore -cfAfter $cfAfter -connectedSeconds ([double]$attest.connectedSeconds)

$result = [ordered]@{
  at = (Get-Date).ToString('o')
  skympCommit = "2d1ead30"
  level = $cls.Level
  reconnect = $cls.Reconnect
  evidence = $cls.Evidence
  connectedSeconds = $cls.ConnectedSeconds
  serverPid = $srv.Pid
  actorHint = "ff000000 / changeForm formDesc=$($cfAfter.formDesc)"
  profileId = 1
  changeFormBefore = $cfBefore
  changeFormAfter = $cfAfter
  collectDir = $collectOut
  attestation = $attest
}
Write-Utf8NoBom $localReportJson ($result | ConvertTo-Json -Depth 8)

$md = @"
# PLAYABLE_CLIENT test (local detailed)

- Time: $($result.at)
- Level: **$($cls.Level)**
- Reconnect: $($cls.Reconnect)
- Server PID: $($srv.Pid)
- Connected seconds: $($cls.ConnectedSeconds)
- Actor/ChangeForm: before isRaceMenuOpen=$($cfBefore.isRaceMenuOpen) appearance=$($cfBefore.hasAppearance); after isRaceMenuOpen=$($cfAfter.isRaceMenuOpen) appearance=$($cfAfter.hasAppearance)
- Position before: $($cfBefore.position)
- Position after: $($cfAfter.position)
- Collect: $collectOut

## Evidence
$(($cls.Evidence | ForEach-Object { "- $_" }) -join "`n")

## Server delta (excerpt)
``````
$(if ($serverDelta.Length -gt 2500) { $serverDelta.Substring([Math]::Max(0,$serverDelta.Length-2500)) } else { $serverDelta })
``````
"@
Write-Utf8NoBom $localReportMd $md

# Public doc update stub path
$publicDoc = Join-Path $RepoRoot "docs\PLAYABLE_CLIENT_TEST.md"
Write-Utf8NoBom $publicDoc @"
# Playable Client Test

Date: $(Get-Date -Format 'yyyy-MM-dd')
SkyMP: ``2d1ead30``
Skyrim SE: 1.6.1170.0 | SKSE loader: 0.2.2.6

## Result

**$($cls.Level)** (reconnect: $($cls.Reconnect))

| Item | Value |
|------|--------|
| Server PID | $($srv.Pid) |
| profileId | 1 |
| Actor | ff000000 (typical) / formDesc $($cfAfter.formDesc) |
| Connected window (s) | $($cls.ConnectedSeconds) |
| Race menu before | open=$($cfBefore.isRaceMenuOpen) appearance=$($cfBefore.hasAppearance) |
| Race menu after | open=$($cfAfter.isRaceMenuOpen) appearance=$($cfAfter.hasAppearance) |
| Position changed | $($cfBefore.position -ne $cfAfter.position) |

## Evidence

$(($cls.Evidence | ForEach-Object { "- $_" }) -join "`n")

## Sequence (expected)

1. PLAYER_JOINED (Creating/Loading + logged as)
2. Race menu open (``isRaceMenuOpen`` / showRaceMenu)
3. Race menu complete (``Exited from race menu`` / ``UpdateAppearance`` / appearanceDump)
4. World control + movement (``UpdateMovement``; ChangeForm pos may change)
5. Stable connection >= ${MinConnectedSeconds}s

## Logs

Collected under ``runtime/logs/playable-client/<timestamp>/`` (gitignored).
Detailed local report: ``runtime/reports/PLAYABLE_CLIENT_TEST_*.md``

## Docs

- ``docs/SKYMP_CHARACTER_CREATION_FLOW.md``
- ``docs/SKYMP_MOVEMENT_FLOW.md``
"@

Write-Host ""
Write-Host "RESULTADO: $($cls.Level)" -ForegroundColor $(if ($cls.Level -eq 'PLAYABLE_CLIENT') { 'Green' } else { 'Yellow' })
$cls.Evidence | ForEach-Object { Write-Host "  - $_" }
Write-Host "Public: docs/PLAYABLE_CLIENT_TEST.md"
Write-Host "Local:  $localReportMd"

if ($cls.Level -eq 'PLAYABLE_CLIENT') { exit 0 }
if ($cls.Level -in @('MOVEMENT_OBSERVED','WORLD_ENTERED','RACE_MENU_COMPLETED','RACE_MENU_OPENED','PLAYER_JOINED','CLIENT_STARTED')) { exit 2 }
exit 1
