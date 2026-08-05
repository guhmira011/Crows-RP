<#
.SYNOPSIS
  Inicia o Skyrim via skse64_loader.exe apos validar cliente e servidor.
#>
[CmdletBinding()]
param(
  [string]$SkyrimPath = "",
  [switch]$CaptureLogs
)

$ErrorActionPreference = "Stop"
. "$PSScriptRoot\SkyMpClientCommon.ps1"

$RepoRoot = $script:RepoRoot
$logsDir = Join-Path $RepoRoot "runtime\logs"
New-Item -ItemType Directory -Force -Path $logsDir | Out-Null

function Fail([string]$m) { Write-Error $m; exit 1 }

$statePath = Get-InstallStatePath
if (-not (Test-Path $statePath)) { Fail "Cliente nao instalado (falta client-install-state.json). Rode Install-SkyMpClient.ps1." }
$state = Get-Content $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
if ($state.status -ne "Installed") { Fail "Status do cliente: $($state.status)" }

$sk = if ($SkyrimPath) { $SkyrimPath } else { $state.skyrimPath }
if (-not (Test-Path $sk)) { Fail "SkyrimPath invalido: $sk" }

$loader = Join-Path $sk "skse64_loader.exe"
if (-not (Test-Path $loader)) { Fail "skse64_loader.exe ausente" }

# Spot-check required files from install state
$requiredHints = @(
  "Data\Platform\Plugins\skymp5-client.js",
  "Data\SKSE\Plugins\SkyrimPlatform.dll",
  "Data\SKSE\Plugins\MpClientPlugin.dll"
)
foreach ($h in $requiredHints) {
  $p = Join-Path $sk $h
  if (-not (Test-Path $p)) { Fail "Arquivo instalado ausente: $h" }
}

$srv = Test-SkyMpServerRunning
if (-not $srv.Ok) {
  Write-Host "Servidor inativo ($($srv.Reason)). Iniciando..."
  & (Join-Path $PSScriptRoot "Start-SkyMpServer.ps1") -HostAddress "127.0.0.1" -Port 7777
  if ($LASTEXITCODE -ne 0) { Fail "Falha ao iniciar servidor" }
  $srv = Test-SkyMpServerRunning
  if (-not $srv.Ok) { Fail "Servidor ainda inativo: $($srv.Reason)" }
} else {
  Write-Host "Servidor OK PID=$($srv.Pid) UDP7777=$($srv.Udp7777) UI3000=$($srv.TcpUi3000)"
  if (-not $srv.Udp7777) { Write-Host "AVISO: UDP 7777 nao listado no netstat" }
  if (-not $srv.TcpUi3000) { Write-Host "AVISO: UI TCP 3000 sem resposta" }
}

# Snapshot log sizes before start
$docs = [Environment]::GetFolderPath("MyDocuments")
$skseLogRoot = Join-Path $docs "My Games\Skyrim Special Edition\SKSE"
$preSnapshot = @()
$searchRoots = @(
  $skseLogRoot,
  (Join-Path $docs "My Games\Skyrim Special Edition\Logs"),
  (Join-Path $sk "Data\SKSE\Plugins"),
  (Join-Path $sk "Data\Platform"),
  (Join-Path $RepoRoot "runtime\logs")
) | Where-Object { $_ -and (Test-Path $_) }

$startedAt = Get-Date
foreach ($root in $searchRoots) {
  Get-ChildItem $root -Recurse -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Extension -match '\.(log|txt)$' } |
    ForEach-Object {
      $preSnapshot += [pscustomobject]@{ Path = $_.FullName; Length = $_.Length; LastWriteTime = $_.LastWriteTime }
    }
}

$meta = [ordered]@{
  startedAt = $startedAt.ToString("o")
  skyrimPath = $sk
  loader = $loader
  serverPid = $srv.Pid
  captureLogs = [bool]$CaptureLogs
  preLogSnapshotCount = $preSnapshot.Count
}
$clientMetaPath = Join-Path $RepoRoot "runtime\client-launch.meta.json"
Write-Utf8NoBom $clientMetaPath ($meta | ConvertTo-Json -Depth 5)
Write-Utf8NoBom (Join-Path $RepoRoot "runtime\client-prelog-snapshot.json") ($preSnapshot | ConvertTo-Json -Depth 4)

Write-Host "Iniciando SKSE..."
Write-Host "  $loader"
Write-Host "  WorkDir: $sk"
Write-Host "  StartedAt: $($startedAt.ToString('o'))"

$p = Start-Process -FilePath $loader -WorkingDirectory $sk -PassThru
$meta.clientPid = $p.Id
$meta.clientProcessName = $p.ProcessName
Write-Utf8NoBom $clientMetaPath ($meta | ConvertTo-Json -Depth 5)
Set-Content (Join-Path $RepoRoot "runtime\client.pid") $p.Id -Encoding ASCII

Write-Host "PID cliente: $($p.Id)"
Write-Host "Logs tipicos (quando existirem):"
Write-Host "  $skseLogRoot"
Write-Host "  Documents\My Games\Skyrim Special Edition\..."
Write-Host "Meta: $clientMetaPath"
Write-Host "Apos jogar, rode: .\scripts\Collect-SkyMpClientLogs.ps1"
if ($CaptureLogs) {
  Write-Host "CaptureLogs: aguarde alguns segundos e colete manualmente com Collect-SkyMpClientLogs.ps1"
}
exit 0
