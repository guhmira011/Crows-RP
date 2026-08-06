#Requires -Version 5.1
<#
.SYNOPSIS
  Injeta relay SKYRP-HUD-RELAY no skymp5-client.js de staging/artifacts
  para encaminhar CustomPacket -> globalThis.__crowsOnCustomPacket.
  Nao modifica upstream/skymp sources.
#>
param(
  [string]$ClientJs = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
if (-not $ClientJs) {
  $ClientJs = Join-Path $RepoRoot "runtime\client-staging\Data\Platform\Plugins\skymp5-client.js"
}

if (-not (Test-Path $ClientJs)) {
  throw "Arquivo nao encontrado: $ClientJs"
}

$text = Get-Content -Path $ClientJs -Raw -Encoding UTF8
if ($text -match "SKYRP-HUD-RELAY") {
  Write-Host "OK: HUD relay ja presente em $ClientJs"
  exit 0
}

$needle = '_this.controller.emitter.emit("customPacketMessage", event);'
$insert = '_this.controller.emitter.emit("customPacketMessage", event);' +
  ' /* SKYRP-HUD-RELAY */ try { if (typeof globalThis.__crowsOnCustomPacket === "function" && event && event.message && event.message.contentJsonDump) { globalThis.__crowsOnCustomPacket(event.message.contentJsonDump); } } catch (_crowsRelayErr) {}'

$searchFrom = 0
$replaced = $false
while (($idx = $text.IndexOf($needle, $searchFrom)) -ge 0) {
  $windowStart = [Math]::Max(0, $idx - 200)
  $window = $text.Substring($windowStart, [Math]::Min(400, $text.Length - $windowStart))
  if ($window -match "CustomPacket") {
    $text = $text.Remove($idx, $needle.Length).Insert($idx, $insert)
    $replaced = $true
    break
  }
  $searchFrom = $idx + $needle.Length
}

if (-not $replaced) {
  throw "Nao foi possivel localizar emit CustomPacket para patch (bundle inesperado)"
}

Set-Content -Path $ClientJs -Value $text -Encoding UTF8 -NoNewline
Write-Host "Patch SKYRP-HUD-RELAY aplicado em $ClientJs"
exit 0
