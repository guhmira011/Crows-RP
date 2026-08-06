#Requires -Version 5.1
param([switch]$SkipInstall)
$ErrorActionPreference = "Stop"
$target = Join-Path (Split-Path -Parent $PSScriptRoot) "integration\skymp-ui\scripts\Test-SkyMpUi.ps1"
& $target -SkipInstall:$SkipInstall
exit $LASTEXITCODE
