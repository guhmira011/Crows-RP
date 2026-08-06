#Requires -Version 5.1
<#
.SYNOPSIS
  Valida que manifest.json bate exatamente com os arquivos no disco (hash + tamanho).
  Falha com exit code != 0 se houver divergência — gate de empacotamento.
#>
param(
  [Parameter(Mandatory = $true)][string]$PackageRoot
)

$ErrorActionPreference = "Stop"
if (-not (Test-Path $PackageRoot)) { throw "PackageRoot ausente: $PackageRoot" }
$manifestPath = Join-Path $PackageRoot "manifest.json"
if (-not (Test-Path $manifestPath)) { throw "manifest.json ausente em $PackageRoot" }

$raw = Get-Content $manifestPath -Raw -Encoding UTF8
$doc = $raw | ConvertFrom-Json
$files = if ($doc.files) { @($doc.files) } else { @($doc) }

$errors = @()
$checked = 0
foreach ($e in $files) {
  $rel = [string]$e.relativeDestination
  if (-not $rel -or $rel -ieq 'manifest.json') { continue }
  $type = [string]$e.type
  $isDynamic = ($type -ieq 'dynamic') -or ($rel -replace '\\','/' -ieq 'Data/Platform/Plugins/skymp5-client-settings.txt')
  if ($isDynamic) { continue }

  $full = Join-Path $PackageRoot ($rel -replace '/', '\')
  if (-not (Test-Path $full -PathType Leaf)) {
    $errors += "${rel}: ausente"
    continue
  }
  $size = (Get-Item $full).Length
  $expectedSize = [int64]$e.size
  if ($size -ne $expectedSize) {
    $errors += "${rel}: tamanho $size != $expectedSize"
    continue
  }
  $hash = (Get-FileHash -Path $full -Algorithm SHA256).Hash.ToUpperInvariant()
  $expected = ([string]$e.sha256).Trim().ToUpperInvariant()
  if ($hash -ne $expected) {
    $errors += "${rel}: hash $hash != $expected"
    continue
  }
  $checked++
}

if ($errors.Count -gt 0) {
  Write-Host "FAIL: $($errors.Count) inconsistência(s) em $PackageRoot"
  $errors | Select-Object -First 30 | ForEach-Object { Write-Host "  $_" }
  exit 1
}

Write-Host "OK: ValidateOfficialClientPackage - $checked arquivos estaticos validos em $PackageRoot"
exit 0
