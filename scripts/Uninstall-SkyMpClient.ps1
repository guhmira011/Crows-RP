<#
.SYNOPSIS
  Desinstala o cliente SkyMP e restaura backups.
#>
[CmdletBinding()]
param(
  [switch]$WhatIf
)

$ErrorActionPreference = "Stop"
. "$PSScriptRoot\SkyMpClientCommon.ps1"

$RepoRoot = $script:RepoRoot
$statePath = Get-InstallStatePath
$logsDir = Join-Path $RepoRoot "runtime\logs"
New-Item -ItemType Directory -Force -Path $logsDir | Out-Null
$logFile = Join-Path $logsDir ("uninstall-client-{0:yyyyMMdd-HHmmss}.log" -f (Get-Date))

function Log([string]$m) {
  $line = "[{0:yyyy-MM-dd HH:mm:ss}] {1}" -f (Get-Date), $m
  Write-Host $line
  Add-Content -Path $logFile -Value $line -Encoding UTF8
}

function Fail([string]$m) { Log "ERRO: $m"; throw $m }

Log "=== Uninstall-SkyMpClient ==="
Log "WhatIf=$WhatIf Log=$logFile"

if (-not (Test-Path $statePath)) { Fail "client-install-state.json ausente" }
$state = Get-Content $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
if ($state.status -ne "Installed") {
  Fail "Status atual e '$($state.status)', esperado Installed"
}

$sk = $state.skyrimPath
if (-not (Test-Path $sk)) { Fail "SkyrimPath do state invalido: $sk" }
if (-not (Test-Path (Join-Path $sk "SkyrimSE.exe"))) { Fail "SkyrimSE.exe nao encontrado em $sk" }

$backupRoot = $state.backupDirectory
$backupManifestPath = Join-Path $backupRoot "backup-manifest.json"
$backupMap = @{}
if (Test-Path $backupManifestPath) {
  $bm = Get-Content $backupManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  foreach ($f in @($bm.files)) {
    if ($f.relativePath) { $backupMap[$f.relativePath] = $f }
  }
}

$ts = Get-Date -Format "yyyyMMdd-HHmmss"
$recoveryRoot = Join-Path $RepoRoot "runtime\recovery\$ts"
$actions = @()

foreach ($f in @($state.files)) {
  if ($f.action -eq "Skipped" -or $f.class -eq "IDENTICAL") {
    Log "Skip identical $($f.relativePath)"
    continue
  }

  $rel = $f.relativePath
  $dest = Join-Path $sk $rel
  if (-not (Test-Path $dest)) {
    Log "AVISO: destino ja ausente $rel"
    $actions += "missing:$rel"
    continue
  }

  $currentHash = Get-FileSha256 $dest
  $expectedInstalled = ([string]$f.installedSha256).ToUpperInvariant()
  $changedAfter = ($expectedInstalled -and $currentHash -ne $expectedInstalled)

  if ($WhatIf) {
    Log ("WhatIf: {0} changedAfter={1} originalExisted={2}" -f $rel, $changedAfter, $f.originalExisted)
    continue
  }

  if ($changedAfter) {
    $rec = Join-Path $recoveryRoot $rel
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $rec) | Out-Null
    Copy-Item -LiteralPath $dest -Destination $rec -Force
    Log "Moved modified file to recovery: $rel"
    $actions += "recovery:$rel"
  }

  if ($f.originalExisted) {
    $bf = $backupMap[$rel]
    if (-not $bf -or -not $bf.backupPath -or -not (Test-Path $bf.backupPath)) {
      Fail "Backup ausente para restaurar $rel"
    }
    Copy-Item -LiteralPath $bf.backupPath -Destination $dest -Force
    $rh = Get-FileSha256 $dest
    if ($bf.originalSha256 -and $rh -ne ([string]$bf.originalSha256).ToUpperInvariant()) {
      Fail "Restore hash mismatch $rel"
    }
    Log "Restored $rel"
    $actions += "restored:$rel"
  } else {
    # Created by us: remove only if still matches installed hash OR we already recovered modified copy
    if (-not $changedAfter -or $true) {
      # If changedAfter, current was copied to recovery; still remove/replace - for NEW we delete
      Remove-Item -LiteralPath $dest -Force
      Log "Removed NEW file $rel"
      $actions += "removed:$rel"
      # prune empty dirs lightly (Platform/SKSE only under Data)
    }
  }
}

$extraPath = Join-Path $RepoRoot "runtime\client-install-extra.json"
if (Test-Path $extraPath) {
  $extra = Get-Content $extraPath -Raw -Encoding UTF8 | ConvertFrom-Json
  foreach ($relDir in @($extra.created)) {
    if (-not $relDir) { continue }
    $dirPath = Join-Path $sk $relDir
    if ($WhatIf) {
      Log "WhatIf: remover pasta extra criada $relDir (se vazia)"
      continue
    }
    if (Test-Path $dirPath) {
      $children = Get-ChildItem -LiteralPath $dirPath -Force -ErrorAction SilentlyContinue
      if (-not $children -or $children.Count -eq 0) {
        Remove-Item -LiteralPath $dirPath -Force
        Log "Removed empty extra dir $relDir"
        $actions += "removed-extra-dir:$relDir"
      } else {
        Log "AVISO: pasta extra $relDir nao esta vazia; nao removida"
        $actions += "kept-nonempty-extra:$relDir"
      }
    }
  }
}

if ($WhatIf) {
  Log "WhatIf: nenhuma alteracao."
  exit 0
}

$state.status = "Uninstalled"
$state.uninstalledAt = (Get-Date).ToString("o")
$state.uninstallActions = $actions
$state.recoveryDirectory = $(if (Test-Path $recoveryRoot) { $recoveryRoot } else { $null })
Write-Utf8NoBom $statePath ($state | ConvertTo-Json -Depth 10)
Log "Uninstall completed. Status=Uninstalled"
Write-Host "Log: $logFile"
exit 0
