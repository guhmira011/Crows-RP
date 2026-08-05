<#
.SYNOPSIS
  Coleta logs do cliente/servidor modificados apos o start.
#>
[CmdletBinding()]
param(
  [datetime]$Since = [datetime]::MinValue,
  [string]$OutDir = ""
)

$ErrorActionPreference = "Stop"
. "$PSScriptRoot\SkyMpClientCommon.ps1"

$RepoRoot = $script:RepoRoot
$metaPath = Join-Path $RepoRoot "runtime\client-launch.meta.json"
if ($Since -eq [datetime]::MinValue -and (Test-Path $metaPath)) {
  try {
    $meta = Get-Content $metaPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($meta.startedAt) { $Since = [datetime]::Parse($meta.startedAt) }
  } catch {}
}
if ($Since -eq [datetime]::MinValue) {
  $Since = (Get-Date).AddMinutes(-30)
  Write-Host "AVISO: Using Since=$Since (fallback)"
}

$ts = Get-Date -Format "yyyyMMdd-HHmmss"
if (-not $OutDir) {
  $OutDir = Join-Path $RepoRoot "runtime\logs\client\$ts"
}
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$docs = [Environment]::GetFolderPath("MyDocuments")
$sk = $null
$statePath = Get-InstallStatePath
if (Test-Path $statePath) {
  $sk = (Get-Content $statePath -Raw -Encoding UTF8 | ConvertFrom-Json).skyrimPath
}

$roots = @(
  (Join-Path $docs "My Games\Skyrim Special Edition\SKSE"),
  (Join-Path $docs "My Games\Skyrim Special Edition\Logs"),
  (Join-Path $RepoRoot "runtime\logs")
)
if ($sk) {
  $roots += (Join-Path $sk "Data\SKSE\Plugins")
  $roots += (Join-Path $sk "Data\Platform")
}

$index = @()
foreach ($root in ($roots | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique)) {
  Get-ChildItem $root -Recurse -File -ErrorAction SilentlyContinue |
    Where-Object {
      $_.LastWriteTime -ge $Since -and
      $_.Extension -match '\.(log|txt)$' -and
      $_.FullName -notmatch '\\Saves\\' -and
      $_.Name -notmatch '(?i)save'
    } |
    ForEach-Object {
      $rel = $_.Name
      $destName = ("{0}__{1}" -f ($root.GetHashCode()), $_.Name)
      # Prefer path-based unique name
      $safe = ($_.FullName -replace '[:\\\/]', '_'); if ($safe.Length -gt 180) { $safe = $safe.Substring($safe.Length - 180) }
      $dest = Join-Path $OutDir $safe
      Copy-Item -LiteralPath $_.FullName -Destination $dest -Force
      $index += [ordered]@{
        source = $_.FullName
        copiedTo = $dest
        size = $_.Length
        lastWriteTime = $_.LastWriteTime.ToString("o")
      }
    }
}

# Always copy current server logs if present
foreach ($name in @("skymp-server-stdout.log", "skymp-server-stderr.log")) {
  $p = Join-Path $RepoRoot "runtime\logs\$name"
  if (Test-Path $p) {
    Copy-Item $p (Join-Path $OutDir $name) -Force
    $fi = Get-Item $p
    $index += [ordered]@{
      source = $p
      copiedTo = (Join-Path $OutDir $name)
      size = $fi.Length
      lastWriteTime = $fi.LastWriteTime.ToString("o")
    }
  }
}

Write-Utf8NoBom (Join-Path $OutDir "index.json") (@{
  since = $Since.ToString("o")
  collectedAt = (Get-Date).ToString("o")
  files = $index
} | ConvertTo-Json -Depth 6)

Write-Host "Collected $($index.Count) files -> $OutDir"
Write-Host "Index: $OutDir\index.json"
exit 0
