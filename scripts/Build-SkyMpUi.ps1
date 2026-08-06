#Requires -Version 5.1
param(
  [ValidateSet("Development", "Production")]
  [string]$Configuration = "Production",
  [switch]$Clean,
  [switch]$DeployToStaging,
  [switch]$SkipTests
)
$ErrorActionPreference = "Stop"
$target = Join-Path (Split-Path -Parent $PSScriptRoot) "integration\skymp-ui\scripts\Build-SkyMpUi.ps1"
& $target -Configuration $Configuration -Clean:$Clean -DeployToStaging:$DeployToStaging -SkipTests:$SkipTests
exit $LASTEXITCODE
