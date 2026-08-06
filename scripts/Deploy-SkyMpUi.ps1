#Requires -Version 5.1
param(
  [Parameter(Mandatory = $true)]
  [string]$Destination,
  [switch]$SkipBackup,
  [switch]$UpdateOfficialManifestHint
)
$ErrorActionPreference = "Stop"
$target = Join-Path (Split-Path -Parent $PSScriptRoot) "integration\skymp-ui\scripts\Deploy-SkyMpUi.ps1"
& $target -Destination $Destination -SkipBackup:$SkipBackup -UpdateOfficialManifestHint:$UpdateOfficialManifestHint
exit $LASTEXITCODE
