<#
.SYNOPSIS
  Compila o servidor SkyMP para Linux dentro do Docker e exporta scam_native.node
  para runtime/docker/skymp-server.
#>
[CmdletBinding()]
param(
  [switch]$SkipPull,
  [switch]$ConfigureOnly,
  [int]$Jobs = 0
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$Upstream = Join-Path $RepoRoot "upstream\skymp"
$OutDir = Join-Path $RepoRoot "runtime\docker\skymp-server"
$LinuxBuild = Join-Path $Upstream "build-linux"
$Image = "skymp/skymp-vcpkg-deps:733f2d5"
$BuildScriptHost = Join-Path $RepoRoot "docker\skymp-server\build-linux-in-container.sh"

function Fail([string]$m) { Write-Error $m; exit 1 }

if (-not (Test-Path $Upstream)) { Fail "upstream/skymp ausente" }
if (-not (Test-Path $BuildScriptHost)) { Fail "build-linux-in-container.sh ausente" }
$vcpkgCmake = Join-Path $Upstream "vcpkg\scripts\buildsystems\vcpkg.cmake"
if (-not (Test-Path $vcpkgCmake)) {
  Fail "vcpkg submodule incompleto. Rode: git -C upstream/skymp submodule update --init vcpkg"
}

New-Item -ItemType Directory -Force -Path $OutDir, $LinuxBuild | Out-Null

$vcpkgOverlayDirs = @(
  (Join-Path $LinuxBuild "_vcpkg_buildtrees"),
  (Join-Path $LinuxBuild "_vcpkg_packages"),
  (Join-Path $LinuxBuild "_vcpkg_downloads")
)
foreach ($d in $vcpkgOverlayDirs) { New-Item -ItemType Directory -Force -Path $d | Out-Null }

# LF line endings for the bash script
$shText = [IO.File]::ReadAllText($BuildScriptHost) -replace "`r`n", "`n" -replace "`r", "`n"
$utf8 = New-Object System.Text.UTF8Encoding $false
[IO.File]::WriteAllText($BuildScriptHost, $shText, $utf8)

if (-not $SkipPull) {
  Write-Host "Pull $Image ..."
  docker pull $Image
  docker pull skymp/skymp-runtime-base:733f2d5
}

if ($Jobs -le 0) { $Jobs = [Math]::Max(1, [Environment]::ProcessorCount) }

$srcMount = ($Upstream -replace '\\', '/')
$buildMount = ($LinuxBuild -replace '\\', '/')
$btMount = (($vcpkgOverlayDirs[0]) -replace '\\', '/')
$pkgMount = (($vcpkgOverlayDirs[1]) -replace '\\', '/')
$dlMount = (($vcpkgOverlayDirs[2]) -replace '\\', '/')
$scriptMount = ($BuildScriptHost -replace '\\', '/')

$envConfigure = if ($ConfigureOnly) { "1" } else { "0" }

$dockerArgs = @(
  "run", "--rm",
  "-u", "skymp",
  "-v", "${srcMount}:/src",
  "-v", "${buildMount}:/src/build",
  "-v", "${btMount}:/src/vcpkg/buildtrees",
  "-v", "${pkgMount}:/src/vcpkg/packages",
  "-v", "${dlMount}:/src/vcpkg/downloads",
  "-v", "${scriptMount}:/tmp/build-linux-in-container.sh:ro",
  "-w", "/src",
  "-e", "VCPKG_DISABLE_METRICS=1",
  "-e", "CI=1",
  "-e", "JOBS=$Jobs",
  "-e", "CONFIGURE_ONLY=$envConfigure",
  $Image,
  "bash", "/tmp/build-linux-in-container.sh"
)

Write-Host "Linux build via $Image (jobs=$Jobs)..."
& docker @dockerArgs
if ($LASTEXITCODE -ne 0) { Fail "Build Linux falhou (exit $LASTEXITCODE)" }

if ($ConfigureOnly) {
  Write-Host "ConfigureOnly concluido"
  exit 0
}

$nativeSrc = Join-Path $LinuxBuild "dist\server\scam_native.node"
if (-not (Test-Path $nativeSrc)) {
  $nativeSrc = Join-Path $LinuxBuild "dist/server/scam_native.node"
}
if (-not (Test-Path $nativeSrc)) { Fail "scam_native.node nao encontrado em build-linux/dist/server" }

Copy-Item $nativeSrc (Join-Path $OutDir "scam_native.node") -Force

$distBack = Join-Path $LinuxBuild "dist\server\dist_back"
if (-not (Test-Path $distBack)) { $distBack = Join-Path $LinuxBuild "dist/server/dist_back" }
if (Test-Path $distBack) {
  $dst = Join-Path $OutDir "dist_back"
  if (Test-Path $dst) { Remove-Item $dst -Recurse -Force }
  Copy-Item $distBack $dst -Recurse -Force
}

$pkg = Join-Path $LinuxBuild "dist\server\package.json"
if (-not (Test-Path $pkg)) { $pkg = Join-Path $LinuxBuild "dist/server/package.json" }
if (Test-Path $pkg) {
  Copy-Item $pkg (Join-Path $OutDir "package.json") -Force
}

$native = Join-Path $OutDir "scam_native.node"
$bytes = [IO.File]::ReadAllBytes($native)[0..3]
$isPe = ($bytes[0] -eq 0x4D -and $bytes[1] -eq 0x5A)
$isElf = ($bytes[0] -eq 0x7F -and $bytes[1] -eq 0x45)
if ($isPe) { Fail "Artefato ainda parece PE/Windows" }
if (-not $isElf) { Write-Warning "Magic inesperado; confira o binario manualmente" }

$sizeMb = [Math]::Round((Get-Item $native).Length / 1MB, 1)
Write-Host ("OK: {0} ({1} MB)" -f $native, $sizeMb)
Write-Host "Proximo: .\scripts\Prepare-SkyMpDockerServer.ps1 ; .\scripts\Start-DockerStack.ps1 -Detach"
