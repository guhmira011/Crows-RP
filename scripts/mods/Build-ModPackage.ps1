#Requires -Version 5.1
<#
.SYNOPSIS
  Empacota um diretório de mod (estrutura relativa à raiz do Skyrim) em package.zip.
#>
param(
    [Parameter(Mandatory = $true)][string]$SourceDir,
    [Parameter(Mandatory = $true)][string]$ModId,
    [Parameter(Mandatory = $true)][string]$Version,
    [Parameter(Mandatory = $true)][string]$OutDir,
    [string]$LicenseType = "proprietary-crows",
    [string]$LicenseSource = "internal",
    [string]$ProofReference = "",
    [switch]$RedistributionAllowed
)

$ErrorActionPreference = "Stop"

if (-not $RedistributionAllowed) {
    throw "RedistributionAllowed é obrigatório. Use -RedistributionAllowed."
}

if (-not (Test-Path -LiteralPath $SourceDir)) {
    throw "SourceDir não encontrado: $SourceDir"
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$zipPath = Join-Path $OutDir "package.zip"
if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }

Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory(
    (Resolve-Path -LiteralPath $SourceDir).Path,
    $zipPath,
    [System.IO.Compression.CompressionLevel]::Optimal,
    $false)

$sha = (Get-FileHash -Algorithm SHA256 -LiteralPath $zipPath).Hash.ToLowerInvariant()
$size = (Get-Item -LiteralPath $zipPath).Length

$meta = [ordered]@{
    modId = $ModId
    version = $Version
    package = @{
        fileName = "package.zip"
        sha256 = $sha
        size = $size
    }
    license = @{
        type = $LicenseType
        redistributionAllowed = [bool]$RedistributionAllowed
        source = $LicenseSource
        proofReference = $ProofReference
    }
}

$metaPath = Join-Path $OutDir "package-meta.json"
$meta | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $metaPath -Encoding UTF8

Write-Host "OK package.zip sha256=$sha size=$size"
Write-Output $zipPath
