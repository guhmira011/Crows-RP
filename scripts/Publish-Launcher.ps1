#Requires -Version 5.1
param(
  [string]$Version = "",
  [string]$Configuration = "Release",
  [string]$Runtime = "win-x64"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$PropsPath = Join-Path $RepoRoot "Directory.Build.props"

if (-not $Version) {
  $xml = [xml](Get-Content $PropsPath -Raw)
  $Version = $xml.Project.PropertyGroup.SkyrimRpLauncherVersion
  if (-not $Version) { throw "SkyrimRpLauncherVersion não encontrado em Directory.Build.props" }
}

# Atualiza fonte única de versão
$propsText = Get-Content $PropsPath -Raw
$propsText = [regex]::Replace($propsText, "<SkyrimRpLauncherVersion>.*?</SkyrimRpLauncherVersion>", "<SkyrimRpLauncherVersion>$Version</SkyrimRpLauncherVersion>")
Set-Content -Path $PropsPath -Value $propsText -Encoding UTF8

$out = Join-Path $RepoRoot "artifacts\launcher\publish"
if (Test-Path $out) { Remove-Item $out -Recurse -Force }
New-Item -ItemType Directory -Force -Path $out | Out-Null

Write-Host "Publicando SkyrimRPLauncher $Version ($Configuration, $Runtime)..."
dotnet publish (Join-Path $RepoRoot "SkyrimRPLauncher\SkyrimRPLauncher.csproj") `
  -c $Configuration `
  -r $Runtime `
  --self-contained true `
  -o $out `
  -p:Version=$Version `
  -p:PublishSingleFile=false `
  -p:DebugType=None `
  -p:DebugSymbols=false

Write-Host "OK: $out"
