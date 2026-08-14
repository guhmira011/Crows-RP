#Requires -Version 5.1
<#
.SYNOPSIS
  Gera manifest.json com hashes SHA-256 de todos os arquivos sob SourceDir (paths relativos à raiz Skyrim).
#>
param(
    [Parameter(Mandatory = $true)][string]$SourceDir,
    [Parameter(Mandatory = $true)][string]$ModId,
    [Parameter(Mandatory = $true)][string]$Version,
    [Parameter(Mandatory = $true)][string]$OutFile,
    [string[]]$MutableFiles = @(),
    [string]$DllPublisher = "authorized-partner",
    [string]$DllArchitecture = "x64"
)

$ErrorActionPreference = "Stop"
$root = (Resolve-Path -LiteralPath $SourceDir).Path
$files = @()

Get-ChildItem -LiteralPath $root -Recurse -File | ForEach-Object {
    $rel = $_.FullName.Substring($root.Length).TrimStart('\', '/').Replace('\', '/')
    if ($rel -match '(^|/)\.\.(/|$)' -or $rel.Contains(':')) {
        throw "Path inseguro: $rel"
    }
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $_.FullName).Hash.ToUpperInvariant()
    $mutable = $MutableFiles -contains $rel
    $entry = [ordered]@{
        relativePath = $rel
        size = $_.Length
        sha256 = $hash
        required = $true
        mutable = [bool]$mutable
    }
    if ($rel -match '\.dll$') {
        $entry.architecture = $DllArchitecture
        $entry.publisher = $DllPublisher
    }
    $files += $entry
}

$manifest = [ordered]@{
    schemaVersion = 1
    modId = $ModId
    version = $Version
    files = $files
}

$dir = Split-Path -Parent $OutFile
if ($dir) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
$manifest | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $OutFile -Encoding UTF8
Write-Host "OK manifest $($files.Count) arquivos -> $OutFile"
