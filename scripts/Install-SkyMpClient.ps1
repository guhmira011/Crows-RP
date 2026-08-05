<#
.SYNOPSIS
  Instala o cliente SkyMP do staging no Skyrim de forma reversivel.

.PARAMETER SkyrimPath
.PARAMETER StagingPath
.PARAMETER WhatIf
  Mostra o plano sem alterar arquivos.
.PARAMETER Force
  Reservado; nao usar na primeira instalacao.
#>
[CmdletBinding()]
param(
  [string]$SkyrimPath = "",
  [string]$StagingPath = "",
  [switch]$WhatIf,
  [switch]$Force
)

$ErrorActionPreference = "Stop"
. "$PSScriptRoot\SkyMpClientCommon.ps1"

$RepoRoot = $script:RepoRoot
if (-not $StagingPath) {
  $StagingPath = Join-Path $RepoRoot "runtime\client-staging"
}
$logsDir = Join-Path $RepoRoot "runtime\logs"
New-Item -ItemType Directory -Force -Path $logsDir | Out-Null
$logFile = Join-Path $logsDir ("install-client-{0:yyyyMMdd-HHmmss}.log" -f (Get-Date))

function Log([string]$m) {
  $line = "[{0:yyyy-MM-dd HH:mm:ss}] {1}" -f (Get-Date), $m
  Write-Host $line
  Add-Content -Path $logFile -Value $line -Encoding UTF8
}

function Fail([string]$m) {
  Log "ERRO: $m"
  throw $m
}

Log "=== Install-SkyMpClient ==="
Log "WhatIf=$WhatIf Force=$Force"
Log "Log=$logFile"

if ($Force) {
  Log "AVISO: -Force informado; na primeira instalacao nao e recomendado."
}

# Resolve Skyrim
$sk = Resolve-SkyrimPath -Manual $SkyrimPath
if (-not $sk) { Fail "Skyrim SE com SKSE nao encontrado. Passe -SkyrimPath." }
Log "SkyrimPath=$sk"

$se = Join-Path $sk "SkyrimSE.exe"
$loader = Join-Path $sk "skse64_loader.exe"
$esm = Join-Path $sk "Data\Skyrim.esm"
foreach ($f in @($se, $loader, $esm)) {
  if (-not (Test-Path $f)) { Fail "Arquivo obrigatorio ausente: $f" }
}

$seInfo = Get-Item $se
$loaderInfo = Get-Item $loader
$seVer = Get-FileVersionInfoSafe $se
$skseVer = Get-FileVersionInfoSafe $loader
Log ("SkyrimSE.exe version={0} size={1} date={2}" -f $seVer.FileVersion, $seInfo.Length, $seInfo.LastWriteTime)
Log ("skse64_loader.exe version={0} size={1} date={2}" -f $skseVer.FileVersion, $loaderInfo.Length, $loaderInfo.LastWriteTime)

$hasPlatform = Test-Path (Join-Path $sk "Data\Platform")
$hasSksePlugins = Test-Path (Join-Path $sk "Data\SKSE\Plugins")
Log "Data/Platform exists=$hasPlatform"
Log "Data/SKSE/Plugins exists=$hasSksePlugins"
if ($hasSksePlugins) {
  Get-ChildItem (Join-Path $sk "Data\SKSE\Plugins") -File -ErrorAction SilentlyContinue |
    ForEach-Object { Log ("Existing SKSE plugin: {0}" -f $_.Name) }
}

# Soft compatibility note: flatrim/AE build; cannot auto-detect hard fail without SP matrix
if (-not $seVer.FileVersion) {
  Log "AVISO: nao foi possivel ler FileVersion do SkyrimSE.exe"
}

# Staging
if (-not (Test-Path $StagingPath)) { Fail "Staging ausente: $StagingPath" }
$StagingPath = (Get-Item $StagingPath).FullName
Log "StagingPath=$StagingPath"

$entries = Read-StagingManifest $StagingPath
# Never install the staging manifest itself into Skyrim
$entries = @($entries | Where-Object {
  (Normalize-RelPath $_.relativeDestination) -ne "manifest.json"
})
Log "Manifest entries (installable)=$($entries.Count)"

$validation = Test-StagingManifest -StagingPath $StagingPath -Entries $entries
Log "Staging validation: Valid=$($validation.Valid)/$($validation.Total) Ok=$($validation.Ok)"
if (-not $validation.Ok) {
  Log ("InvalidHash={0}" -f ($validation.InvalidHash -join ", "))
  Log ("Missing={0}" -f ($validation.Missing -join ", "))
  Log ("Unsafe={0}" -f ($validation.Unsafe -join ", "))
  Fail "Staging invalido. Veja docs/CLIENT_STAGING_VALIDATION.md apos regenerar."
}

# Write validation report
$reportPath = Join-Path $RepoRoot "docs\CLIENT_STAGING_VALIDATION.md"
$conflictsPreview = Get-ConflictPlan -SkyrimPath $sk -Entries $entries -StagingPath $StagingPath
$newCount = @($conflictsPreview | Where-Object Class -eq "NEW").Count
$idCount = @($conflictsPreview | Where-Object Class -eq "IDENTICAL").Count
$cfCount = @($conflictsPreview | Where-Object Class -eq "CONFLICT").Count

$md = @"
# Client Staging Validation

Generated: $((Get-Date).ToString('o'))

## Summary

| Metric | Value |
|--------|-------|
| Files in manifest | $($entries.Count) |
| Valid hashes | $($validation.Valid) |
| Invalid hashes | $($validation.InvalidHash.Count) |
| Missing | $($validation.Missing.Count) |
| Unsafe destinations | $($validation.Unsafe.Count) |
| Result | $(if ($validation.Ok) { 'PASS' } else { 'FAIL' }) |

## Destinations vs Skyrim (preview)

| Class | Count |
|-------|-------|
| NEW | $newCount |
| IDENTICAL | $idCount |
| CONFLICT | $cfCount |

## Notable paths

$(($conflictsPreview | Where-Object { $_.RelativePath -match '^(Data\\SKSE\\Plugins|Data\\Platform)' } | ForEach-Object { "- ``$($_.RelativePath)``: $($_.Class)" }) -join "`n")

## Invalid / missing / unsafe

$(if ($validation.InvalidHash.Count) { ($validation.InvalidHash | ForEach-Object { "- hash: ``$_``" }) -join "`n" } else { "- (none)" })
$(if ($validation.Missing.Count) { ($validation.Missing | ForEach-Object { "- missing: ``$_``" }) -join "`n" } else { "" })
$(if ($validation.Unsafe.Count) { ($validation.Unsafe | ForEach-Object { "- unsafe: ``$_``" }) -join "`n" } else { "" })
"@
Write-Utf8NoBom $reportPath $md
Log "Wrote $reportPath"

# Plan
Log "=== INSTALL PLAN ==="
Log "NEW=$newCount IDENTICAL=$idCount CONFLICT=$cfCount"
$conflictsPreview | Where-Object Class -eq "CONFLICT" | ForEach-Object {
  Log ("CONFLICT {0}" -f $_.RelativePath)
}
$toCopy = @($conflictsPreview | Where-Object { $_.Class -ne "IDENTICAL" })
Log "Files to copy (NEW+CONFLICT)=$($toCopy.Count)"

if ($WhatIf) {
  Log "WhatIf: nenhuma alteracao realizada."
  Write-Host ""
  Write-Host "WhatIf OK. Rode sem -WhatIf para instalar."
  exit 0
}

# Existing install state?
$statePath = Get-InstallStatePath
if ((Test-Path $statePath) -and -not $Force) {
  try {
    $prev = Get-Content $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($prev.status -eq "Installed") {
      Fail "Ja existe instalacao ativa em client-install-state.json. Use Uninstall antes ou -Force (nao recomendado)."
    }
  } catch {}
}

# Backup
$ts = Get-Date -Format "yyyyMMdd-HHmmss"
$backupRoot = Join-Path $RepoRoot "runtime\backups\client-install\$ts"
New-Item -ItemType Directory -Force -Path $backupRoot | Out-Null
Log "BackupRoot=$backupRoot"

$backupFiles = @()
$installedFiles = @()

foreach ($p in $conflictsPreview) {
  $rel = $p.RelativePath
  $src = Join-Path $StagingPath $rel
  $dest = Join-Path $sk $rel

  if ($p.Class -eq "IDENTICAL") {
    $installedFiles += [ordered]@{
      relativePath = $rel
      class = "IDENTICAL"
      action = "Skipped"
      installedSha256 = $p.SourceHash
      originalExisted = $true
      originalSha256 = $p.DestHash
    }
    continue
  }

  $originalExisted = $p.DestExists
  $originalSize = $null
  $originalSha = $null
  $backupRel = $null

  if ($originalExisted) {
    $originalSize = (Get-Item $dest).Length
    $originalSha = $p.DestHash
    $backupTarget = Join-Path $backupRoot $rel
    $backupDir = Split-Path -Parent $backupTarget
    New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
    Copy-Item -LiteralPath $dest -Destination $backupTarget -Force:$false
    # verify backup
    $bh = Get-FileSha256 $backupTarget
    if ($bh -ne $originalSha) { Fail "Backup hash mismatch for $rel" }
    $backupRel = $rel
    Log "Backed up $rel"
  }

  $destDir = Split-Path -Parent $dest
  if (-not (Test-Path $destDir)) { New-Item -ItemType Directory -Force -Path $destDir | Out-Null }

  # Copy without silent overwrite of unknown files: for CONFLICT we already backed up
  if (Test-Path $dest) {
    # Replace only after backup
    Copy-Item -LiteralPath $src -Destination $dest -Force
  } else {
    Copy-Item -LiteralPath $src -Destination $dest
  }

  $ih = Get-FileSha256 $dest
  if ($ih -ne $p.SourceHash) { Fail "Dest hash mismatch after copy: $rel" }
  $isz = (Get-Item $dest).Length
  $exp = ($entries | Where-Object { (Normalize-RelPath $_.relativeDestination) -eq $rel } | Select-Object -First 1)
  if ($exp -and $isz -ne [int64]$exp.size) { Fail "Dest size mismatch: $rel" }

  # Zone.Identifier note
  $zone = $dest + ":Zone.Identifier"
  if (Test-Path $zone) { Log "AVISO: Zone.Identifier presente em $rel (nao removido)" }

  if ($rel -match '\.dll$') {
    $arch = Get-PeMachineType $dest
    Log "DLL $rel arch=$arch"
    if ($arch -ne "x64") { Log "AVISO: DLL nao x64: $rel ($arch)" }
  }

  $backupFiles += [ordered]@{
    relativePath = $rel
    originalExisted = $originalExisted
    originalSize = $originalSize
    originalSha256 = $originalSha
    backupPath = $(if ($backupRel) { Join-Path $backupRoot $backupRel } else { $null })
    installedSha256 = $ih
  }

  $installedFiles += [ordered]@{
    relativePath = $rel
    class = $p.Class
    action = $(if ($originalExisted) { "Replaced" } else { "Created" })
    installedSha256 = $ih
    installedSize = $isz
    originalExisted = $originalExisted
    originalSha256 = $originalSha
  }
  Log "Installed $rel ($($p.Class))"
}

$backupManifest = [ordered]@{
  createdAt = (Get-Date).ToString("o")
  skyrimPath = $sk
  files = $backupFiles
}
Write-Utf8NoBom (Join-Path $backupRoot "backup-manifest.json") ($backupManifest | ConvertTo-Json -Depth 8)

$state = [ordered]@{
  installedAt = (Get-Date).ToString("o")
  skyrimPath = $sk
  sourceManifest = (Join-Path $StagingPath "manifest.json")
  backupDirectory = $backupRoot
  files = $installedFiles
  status = "Installed"
  skyrimSeVersion = $seVer.FileVersion
  skseVersion = $skseVer.FileVersion
}
Write-Utf8NoBom (Get-InstallStatePath) ($state | ConvertTo-Json -Depth 8)

# Post-check required files from manifest flags
$required = @($entries | Where-Object { $_.required })
foreach ($r in $required) {
  $rel = Normalize-RelPath $r.relativeDestination
  $dest = Join-Path $sk $rel
  if (-not (Test-Path $dest)) { Fail "Required missing after install: $rel" }
  $h = Get-FileSha256 $dest
  if ($h -ne ([string]$r.sha256).ToUpperInvariant()) { Fail "Required hash fail: $rel" }
  Log "Required OK $rel"
}

Log "Install completed successfully."
Write-Host "State: $(Get-InstallStatePath)"
Write-Host "Backup: $backupRoot"
exit 0
