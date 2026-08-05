<#
.SYNOPSIS
  Prepara/restaura SkyrimPrefs para teste em janela (borderless windowed).
#>
[CmdletBinding()]
param(
  [ValidateSet('WindowedTest', 'Restore')]
  [string]$Action = 'WindowedTest'
)

$ErrorActionPreference = "Stop"
. "$PSScriptRoot\SkyMpClientCommon.ps1"

$docs = [Environment]::GetFolderPath('MyDocuments')
$prefs = Join-Path $docs "My Games\Skyrim Special Edition\SkyrimPrefs.ini"
if (-not (Test-Path $prefs)) { throw "SkyrimPrefs.ini nao encontrado" }

$bakDir = Join-Path $script:RepoRoot "runtime\test-profiles\client-1"
New-Item -ItemType Directory -Force -Path $bakDir | Out-Null
$bak = Join-Path $bakDir "SkyrimPrefs.ini.pre-windowed-test"

function Set-IniValue([string]$text, [string]$key, [string]$value) {
  if ($text -match "(?m)^$key=") {
    return [regex]::Replace($text, "(?m)^$key=.*$", "$key=$value")
  }
  return $text + "`r`n$key=$value`r`n"
}

switch ($Action) {
  'WindowedTest' {
    if (-not (Test-Path $bak)) {
      Copy-Item -LiteralPath $prefs -Destination $bak -Force
      Write-Host "Backup: $bak"
    } else {
      Write-Host "Backup ja existe, nao sobrescrevendo: $bak"
    }
    $t = Get-Content $prefs -Raw -Encoding UTF8
    $t = Set-IniValue $t 'bFull Screen' '0'
    $t = Set-IniValue $t 'bBorderless' '1'
    Write-Utf8NoBom $prefs $t
    Write-Host "Prefs: bFull Screen=0 bBorderless=1 (teste janela)"
  }
  'Restore' {
    if (-not (Test-Path $bak)) { throw "Backup ausente: $bak" }
    Copy-Item -LiteralPath $bak -Destination $prefs -Force
    Write-Host "Prefs restaurados de $bak"
  }
}
