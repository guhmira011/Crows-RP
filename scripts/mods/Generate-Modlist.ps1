#Requires -Version 5.1
<#
.SYNOPSIS
  Gera channels/<channel>/modlist.json a partir de pacotes publicados no feed.
#>
param(
    [ValidateSet("stable", "beta", "development")]
    [string]$Channel = "beta",
    [string]$ModlistVersion = "0.1.0",
    [string]$FeedRoot = "",
    [string]$MinimumLauncherVersion = "0.3.0",
    [string]$PublicBaseUrl = "http://152.243.189.244:8090/mods",
    [string[]]$PluginsTxtOrder = @(
        "Skyrim.esm", "Update.esm", "Dawnguard.esm", "HearthFires.esm", "Dragonborn.esm"
    )
)

$ErrorActionPreference = "Stop"
$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
if ([string]::IsNullOrWhiteSpace($FeedRoot)) {
    $FeedRoot = Join-Path $repoRoot "runtime\update-feed\mods"
}

$packagesRoot = Join-Path $FeedRoot "packages"
if (-not (Test-Path -LiteralPath $packagesRoot)) {
    throw "Nenhum pacote em $packagesRoot"
}

$mods = @()
$loadOrder = 100
Get-ChildItem -LiteralPath $packagesRoot -Directory | Sort-Object Name | ForEach-Object {
    $modId = $_.Name
    $versions = Get-ChildItem -LiteralPath $_.FullName -Directory | Sort-Object {
        [version]($_.Name -replace '[^\d\.].*', '')
    } -Descending
    if (-not $versions) { return }
    $verDir = $versions[0]
    $version = $verDir.Name
    $metaPath = Join-Path $verDir.FullName "package-meta.json"
    if (-not (Test-Path -LiteralPath $metaPath)) { throw "package-meta.json ausente: $metaPath" }
    $meta = Get-Content -LiteralPath $metaPath -Raw | ConvertFrom-Json
    if (-not $meta.license.redistributionAllowed) {
        throw "Mod $modId sem redistributionAllowed — bloqueado."
    }

    $mods += [ordered]@{
        id = $modId
        name = $modId
        version = $version
        required = $true
        distribution = @{
            type = "crows-cdn"
            packageUrl = "$PublicBaseUrl/packages/$modId/$version/package.zip"
        }
        package = @{
            size = [long]$meta.package.size
            sha256 = ([string]$meta.package.sha256).ToLowerInvariant()
        }
        manifestUrl = "$PublicBaseUrl/manifests/$modId/$version/manifest.json"
        license = @{
            type = [string]$meta.license.type
            redistributionAllowed = $true
            source = [string]$meta.license.source
            proofReference = [string]$meta.license.proofReference
        }
        dependencies = @()
        conflicts = @()
        overrides = @()
        loadOrder = $loadOrder
    }
    $loadOrder += 10
}

$modlist = [ordered]@{
    schemaVersion = 1
    modlistVersion = $ModlistVersion
    channel = $Channel
    serverId = "crows-rp"
    publishedAt = (Get-Date).ToUniversalTime().ToString("o")
    minimumLauncherVersion = $MinimumLauncherVersion
    pluginsTxtOrder = $PluginsTxtOrder
    mods = $mods
    forbiddenFiles = @()
    forbiddenPlugins = @()
    supportedSkyrimVersions = @("1.6.1170", "1.6.1170.0")
    supportedSkseVersions = @("1.6.1170", "1.6.1170.0")
}

$outDir = Join-Path $FeedRoot "channels\$Channel"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$outFile = Join-Path $outDir "modlist.json"
$modlist | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $outFile -Encoding UTF8
Write-Host "OK $outFile ($($mods.Count) mods)"
