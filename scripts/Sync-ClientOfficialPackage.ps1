#Requires -Version 5.1
<#
.SYNOPSIS
  Sincroniza runtime/client-staging para o pacote oficial usado pelo launcher:
  %LocalAppData%\CrowsRP\ClientProfile\official\current

  Regenera manifest.json SEMPRE a partir dos arquivos no destino (hashes/tamanhos do disco).
  Para publicar o feed HTTP do jogador, preferir Publish-ClientOfficialPackage.ps1.
#>
param(
  [string]$StagingPath = "",
  [string]$Destination = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
if (-not $StagingPath) { $StagingPath = Join-Path $RepoRoot "runtime\client-staging" }
if (-not $Destination) {
  $Destination = Join-Path $env:LOCALAPPDATA "CrowsRP\ClientProfile\official\current"
}

if (-not (Test-Path $StagingPath)) { throw "Staging ausente: $StagingPath" }
$manifestSrc = Join-Path $StagingPath "manifest.json"
if (-not (Test-Path $manifestSrc)) { throw "manifest.json ausente em staging" }

Write-Host "Staging: $StagingPath"
Write-Host "Destino: $Destination"

if (Test-Path $Destination) {
  Remove-Item $Destination -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $Destination | Out-Null

# Copia árvore; regeneramos manifest.json depois
robocopy $StagingPath $Destination /E /NFL /NDL /NJH /NJS /nc /ns /np | Out-Null
# robocopy: 0-7 = sucesso parcial/ok
if ($LASTEXITCODE -ge 8) { throw "robocopy falhou: $LASTEXITCODE" }

# Metadados (required/purpose) do manifesto antigo; hashes/tamanhos sempre do disco atual.
$meta = @{}
$entries = Get-Content $manifestSrc -Raw -Encoding UTF8 | ConvertFrom-Json
foreach ($e in @($entries)) {
  $key = (([string]$e.relativeDestination) -replace '/', '\').ToLowerInvariant()
  $meta[$key] = $e
}

$portable = @()
Get-ChildItem -Path $Destination -Recurse -File | ForEach-Object {
  $rel = $_.FullName.Substring($Destination.Length).TrimStart('\')
  if ($rel -ieq 'manifest.json') { return }
  $key = $rel.ToLowerInvariant()
  $e = $meta[$key]
  $hash = (Get-FileHash -Path $_.FullName -Algorithm SHA256).Hash.ToUpperInvariant()
  $required = if ($null -ne $e) { [bool]$e.required } else {
    # Heurística: SKSE raiz + DLLs/plugins/JS principais são obrigatórios
    ($rel -match '^skse64_') -or ($rel -match '\\(SKSE\\Plugins\\|Platform\\Plugins\\)|SkyrimPlatform|MpClient|skymp5-client\.js$')
  }
  $relPosix = ($rel -replace '\\', '/')
  $isDynamicSettings = $relPosix -ieq 'Data/Platform/Plugins/skymp5-client-settings.txt'
  $entry = [ordered]@{
    relativeDestination = $relPosix
    sha256 = $(if ($isDynamicSettings) { "" } else { $hash })
    size = $(if ($isDynamicSettings) { 0 } else { $_.Length })
    version = "1"
    required = [bool]$required
    purpose = $(if ($null -ne $e -and $e.purpose) { [string]$e.purpose } else { "client" })
  }
  if ($isDynamicSettings) {
    $entry["type"] = "dynamic"
    $entry["owner"] = "CrowsRP"
    $entry["required"] = $true
    $entry["purpose"] = "dynamic-client-settings"
  }
  elseif ($null -ne $e -and $e.PSObject.Properties['type'] -and $e.type) {
    $entry["type"] = [string]$e.type
  }
  $portable += $entry
}
$portable = @($portable | Sort-Object { $_.relativeDestination })

$doc = [ordered]@{
  version = "1"
  packageId = "crows-rp-client"
  generatedAtUtc = (Get-Date).ToUniversalTime().ToString("o")
  files = $portable
}
$json = $doc | ConvertTo-Json -Depth 6
$utf8 = New-Object System.Text.UTF8Encoding $false
[System.IO.File]::WriteAllText((Join-Path $Destination "manifest.json"), $json, $utf8)

Write-Host "OK: $($portable.Count) arquivos em $Destination"
