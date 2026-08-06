#Requires -Version 5.1
<#
.SYNOPSIS
  Publica package.zip + manifest.json no feed local/remoto de mods.
#>
param(
    [Parameter(Mandatory = $true)][string]$ModId,
    [Parameter(Mandatory = $true)][string]$Version,
    [Parameter(Mandatory = $true)][string]$PackageZip,
    [Parameter(Mandatory = $true)][string]$ManifestJson,
    [Parameter(Mandatory = $true)][string]$PackageMetaJson,
    [string]$FeedRoot = ""
)

$ErrorActionPreference = "Stop"

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
if ([string]::IsNullOrWhiteSpace($FeedRoot)) {
    $FeedRoot = Join-Path $repoRoot "runtime\update-feed\mods"
}

& (Join-Path $PSScriptRoot "Validate-ModRelease.ps1") `
    -PackageZip $PackageZip `
    -ManifestJson $ManifestJson `
    -PackageMetaJson $PackageMetaJson

$pkgDir = Join-Path $FeedRoot "packages\$ModId\$Version"
$manDir = Join-Path $FeedRoot "manifests\$ModId\$Version"
New-Item -ItemType Directory -Force -Path $pkgDir, $manDir | Out-Null

Copy-Item -LiteralPath $PackageZip -Destination (Join-Path $pkgDir "package.zip") -Force
Copy-Item -LiteralPath $ManifestJson -Destination (Join-Path $manDir "manifest.json") -Force
Copy-Item -LiteralPath $PackageMetaJson -Destination (Join-Path $pkgDir "package-meta.json") -Force

Write-Host "Publicado em $FeedRoot"
Write-Host "  packages/$ModId/$Version/package.zip"
Write-Host "  manifests/$ModId/$Version/manifest.json"
