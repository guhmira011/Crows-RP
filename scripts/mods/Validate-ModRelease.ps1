#Requires -Version 5.1
<#
.SYNOPSIS
  Valida um release de mod antes da publicação. Falha se redistributionAllowed=false ou hashes divergem.
#>
param(
    [Parameter(Mandatory = $true)][string]$PackageZip,
    [Parameter(Mandatory = $true)][string]$ManifestJson,
    [Parameter(Mandatory = $true)][string]$PackageMetaJson
)

$ErrorActionPreference = "Stop"

function Fail([string]$msg) { throw "Validate-ModRelease FAILED: $msg" }

if (-not (Test-Path -LiteralPath $PackageZip)) { Fail "package.zip ausente" }
if (-not (Test-Path -LiteralPath $ManifestJson)) { Fail "manifest.json ausente" }
if (-not (Test-Path -LiteralPath $PackageMetaJson)) { Fail "package-meta.json ausente" }

$meta = Get-Content -LiteralPath $PackageMetaJson -Raw | ConvertFrom-Json
$manifest = Get-Content -LiteralPath $ManifestJson -Raw | ConvertFrom-Json

if (-not $meta.license.redistributionAllowed) {
    Fail "license.redistributionAllowed deve ser true"
}

$modId = [string]$meta.modId
$version = [string]$meta.version
if ($modId -notmatch '^[a-z0-9][a-z0-9\-]*$') { Fail "modId inválido: $modId" }
if ($version -notmatch '^\d+\.\d+\.\d+') { Fail "versão inválida: $version" }

$sha = (Get-FileHash -Algorithm SHA256 -LiteralPath $PackageZip).Hash.ToLowerInvariant()
$size = (Get-Item -LiteralPath $PackageZip).Length
if ($sha -ne ([string]$meta.package.sha256).ToLowerInvariant()) { Fail "hash do pacote diverge do meta" }
if ($size -ne [long]$meta.package.size) { Fail "size do pacote diverge do meta" }

$forbidden = @(
    'Data/Skyrim.esm', 'Data/Update.esm', 'Data/Dawnguard.esm',
    'Data/HearthFires.esm', 'Data/Dragonborn.esm', 'SkyrimSE.exe'
)

Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $PackageZip).Path)
try {
    $entryMap = @{}
    foreach ($e in $zip.Entries) {
        if ([string]::IsNullOrEmpty($e.Name)) { continue }
        $rel = $e.FullName.Replace('\', '/').TrimStart('/')
        if ($rel.Contains('..') -or $rel -match '^[A-Za-z]:') { Fail "path inseguro no ZIP: $rel" }
        foreach ($f in $forbidden) {
            if ($rel -ieq $f) { Fail "arquivo Bethesda/proibido no pacote: $rel" }
        }
        $entryMap[$rel.ToLowerInvariant()] = $e
    }

    foreach ($file in $manifest.files) {
        $rel = [string]$file.relativePath
        $key = $rel.Replace('\', '/').TrimStart('/').ToLowerInvariant()
        if (-not $entryMap.ContainsKey($key)) {
            if ($file.required) { Fail "plugin/arquivo ausente no ZIP: $rel" }
            continue
        }
        # Hash check via temp extract of single entry is expensive; size check at least
        $e = $entryMap[$key]
        if ([long]$file.size -gt 0 -and $e.Length -ne [long]$file.size) {
            Fail "tamanho diverge no ZIP: $rel"
        }
    }
}
finally {
    $zip.Dispose()
}

Write-Host "Validate-ModRelease OK: $modId@$version"
