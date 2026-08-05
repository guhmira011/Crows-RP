<#
.SYNOPSIS
  Enable/Disable SkyrimSoulsRE.dll de forma reversivel (apenas rename da DLL).
#>
[CmdletBinding()]
param(
  [string]$SkyrimPath = "",
  [Parameter(Mandatory = $true)]
  [ValidateSet('Enabled', 'Disabled')]
  [string]$State
)

$ErrorActionPreference = "Stop"
. "$PSScriptRoot\SkyMpClientCommon.ps1"

$RepoRoot = $script:RepoRoot
$statePath = Get-InstallStatePath
if (-not $SkyrimPath -and (Test-Path $statePath)) {
  $SkyrimPath = (Get-Content $statePath -Raw -Encoding UTF8 | ConvertFrom-Json).skyrimPath
}
if (-not $SkyrimPath) { throw "SkyrimPath obrigatorio" }

$plugins = Join-Path $SkyrimPath "Data\SKSE\Plugins"
$dll = Join-Path $plugins "SkyrimSoulsRE.dll"
$disabled = Join-Path $plugins "SkyrimSoulsRE.dll.disabled"
$stateFile = Join-Path $RepoRoot "runtime\test-state\skyrim-souls-re.json"
New-Item -ItemType Directory -Force -Path (Split-Path $stateFile) | Out-Null

function Get-DllMeta([string]$Path) {
  $i = Get-Item -LiteralPath $Path
  return [ordered]@{
    path = $Path
    length = $i.Length
    lastWriteTimeUtc = $i.LastWriteTimeUtc.ToString('o')
    sha256 = (Get-FileSha256 $Path)
  }
}

function Read-State {
  if (Test-Path $stateFile) {
    return Get-Content $stateFile -Raw -Encoding UTF8 | ConvertFrom-Json
  }
  return $null
}

$prev = Read-State

switch ($State) {
  'Disabled' {
    if (-not (Test-Path $dll) -and (Test-Path $disabled)) {
      Write-Host "SkyrimSoulsRE ja esta Disabled ($disabled)"
      if (-not $prev) {
        $meta = Get-DllMeta $disabled
        Write-Utf8NoBom $stateFile ([ordered]@{
          status = 'Disabled'
          originalPath = $dll
          disabledPath = $disabled
          disabledAt = (Get-Date).ToString('o')
          file = $meta
          note = 'Already disabled; meta captured from .disabled'
        } | ConvertTo-Json -Depth 6)
      }
      exit 0
    }
    if (-not (Test-Path $dll)) { throw "SkyrimSoulsRE.dll nao encontrado em $plugins" }
    if (Test-Path $disabled) { throw "Conflito: .disabled ja existe junto com .dll ativa" }

    $meta = Get-DllMeta $dll
    Move-Item -LiteralPath $dll -Destination $disabled -Force
    Write-Utf8NoBom $stateFile ([ordered]@{
      status = 'Disabled'
      originalPath = $dll
      disabledPath = $disabled
      disabledAt = (Get-Date).ToString('o')
      file = $meta
      onlyDllRenamed = $true
      otherModFilesUntouched = $true
    } | ConvertTo-Json -Depth 6)

    Write-Host "Disabled: SkyrimSoulsRE.dll -> SkyrimSoulsRE.dll.disabled"
    Write-Host "SHA256=$($meta.sha256) size=$($meta.length)"
    Write-Host "State: $stateFile"
  }
  'Enabled' {
    if ((Test-Path $dll) -and -not (Test-Path $disabled)) {
      Write-Host "SkyrimSoulsRE ja esta Enabled"
      exit 0
    }
    if (-not (Test-Path $disabled)) { throw "Arquivo .disabled ausente; nao ha o que restaurar" }
    if (Test-Path $dll) {
      throw "Conflito: SkyrimSoulsRE.dll ja existe. Nao sobrescrever. Remova/resolva manualmente."
    }

    $current = Get-DllMeta $disabled
    if ($prev -and $prev.file -and $prev.file.sha256) {
      if ($current.sha256 -ne ([string]$prev.file.sha256).ToUpperInvariant() -and
          $current.sha256 -ne [string]$prev.file.sha256) {
        Write-Warning "SHA-256 do .disabled difere do registrado em skyrim-souls-re.json"
        Write-Warning "Registrado: $($prev.file.sha256)"
        Write-Warning "Atual:      $($current.sha256)"
        throw "Abortado: ficheiro .disabled nao corresponde ao estado registado"
      }
      if ($prev.file.length -and ([int64]$prev.file.length -ne $current.length)) {
        throw "Abortado: tamanho do .disabled difere do registado ($($prev.file.length) vs $($current.length))"
      }
    }

    Move-Item -LiteralPath $disabled -Destination $dll -Force
    Write-Utf8NoBom $stateFile ([ordered]@{
      status = 'Enabled'
      originalPath = $dll
      disabledPath = $disabled
      enabledAt = (Get-Date).ToString('o')
      file = $current
      previous = $prev
    } | ConvertTo-Json -Depth 8)

    Write-Host "Enabled: SkyrimSoulsRE.dll restaurada"
    Write-Host "State: $stateFile"
  }
}
