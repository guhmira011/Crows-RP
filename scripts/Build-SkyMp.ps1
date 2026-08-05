<#
.SYNOPSIS
  Configura e compila o SkyMP upstream (etapas documentadas).

.PARAMETER SkyrimPath
  Caminho do Skyrim SE (recomendado).

.PARAMETER Configuration
  Release ou Debug.

.PARAMETER Clean
  Se true, remove a pasta build antes (perigoso). Default false.

.PARAMETER Mode
  Server = so server; Full = server+client+platform
#>
[CmdletBinding()]
param(
  [string]$SkyrimPath = "",
  [ValidateSet("Release", "Debug")]
  [string]$Configuration = "Release",
  [ValidateSet("false","true")]
  [string]$Clean = "false",
  [ValidateSet("Server","Full")]
  [string]$Mode = "Server"
)

$doClean = ($Clean -eq "true")
$ClientAlso = ($Mode -eq "Full")
$ServerOnly = -not $ClientAlso

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$Upstream = Join-Path $RepoRoot "upstream\skymp"
$BuildDir = Join-Path $Upstream "build"
$ReportDir = Join-Path $RepoRoot "runtime\logs"
$ReportPath = Join-Path $ReportDir ("build-report-{0:yyyyMMdd-HHmmss}.txt" -f (Get-Date))

New-Item -ItemType Directory -Force -Path $ReportDir | Out-Null

function Log([string]$msg) {
  $line = "[{0:HH:mm:ss}] {1}" -f (Get-Date), $msg
  Write-Host $line
  Add-Content -Path $ReportPath -Value $line
}

function Fail([string]$msg) {
  Log "ERRO: $msg"
  throw $msg
}

Log "=== Build-SkyMp ==="
Log "Upstream: $Upstream"
Log "Configuration: $Configuration"
Log "Clean: $doClean"
Log "Mode: $Mode"
Log "Report: $ReportPath"

# Env check
& (Join-Path $PSScriptRoot "Check-SkyMpEnvironment.ps1") -SkyrimPath $SkyrimPath
if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) {
  # Check script doesn't set exit code strictly; continue with validation below
}

if (-not (Get-Command yarn -ErrorAction SilentlyContinue)) {
  Fail "Yarn ausente. Instale: npm install --global yarn"
}
if (-not (Get-Command cmake -ErrorAction SilentlyContinue)) {
  Fail "CMake ausente."
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Fail "Node.js ausente."
}

# Resolve Skyrim
if (-not $SkyrimPath) {
  $cfg = Join-Path $env:APPDATA "SkyrimRP\Launcher\config.json"
  if (Test-Path $cfg) {
    $SkyrimPath = (Get-Content $cfg -Raw | ConvertFrom-Json).SkyrimPath
  }
}
if ($SkyrimPath) {
  if (-not (Test-Path (Join-Path $SkyrimPath "SkyrimSE.exe"))) {
    Fail "SKYRIM_DIR inválido: $SkyrimPath"
  }
  Log "SKYRIM_DIR=$SkyrimPath"
} else {
  Log "AVISO: SKYRIM_DIR não informado - cmake sem path de ESM absolutos"
}

Push-Location $Upstream
try {
  Log "Atualizando submódulos (sem reset destrutivo)..."
  git submodule sync --recursive
  git submodule update --init --recursive
  if ($LASTEXITCODE -ne 0) { Fail "Falha em git submodule update" }

  if ($doClean) {
    if (Test-Path $BuildDir) {
      Log "Removendo build/ (Clean=true)..."
      Remove-Item -Recurse -Force $BuildDir
    }
  }

  if (-not (Test-Path $BuildDir)) {
    New-Item -ItemType Directory -Path $BuildDir | Out-Null
  }

  Push-Location $BuildDir
  try {
    $cmakeArgs = @("..", "-G", "Visual Studio 17 2022", "-A", "x64")
    if ($SkyrimPath) {
      $cmakeArgs += "-DSKYRIM_DIR=$SkyrimPath"
    }
    # Offline local server by default (CMake default is ON already)
    $cmakeArgs += "-DOFFLINE_MODE=ON"
    $cmakeArgs += "-DINSTALL_CLIENT_DIST=OFF"

    if ($ServerOnly -and -not $ClientAlso) {
      $cmakeArgs += "-DBUILD_CLIENT=OFF"
      $cmakeArgs += "-DBUILD_SKYRIM_PLATFORM=OFF"
      $cmakeArgs += "-DBUILD_FRONT=OFF"
      Log "Modo ServerOnly: BUILD_CLIENT/PLATFORM/FRONT=OFF"
    } elseif ($ClientAlso) {
      $cmakeArgs += "-DBUILD_CLIENT=ON"
      $cmakeArgs += "-DBUILD_SKYRIM_PLATFORM=ON"
      Log "Modo ClientAlso: CLIENT + SKYRIM_PLATFORM=ON"
    }

    Log ("cmake configure: cmake " + ($cmakeArgs -join " "))
    & cmake @cmakeArgs
    if ($LASTEXITCODE -ne 0) { Fail "cmake configure falhou (exit $LASTEXITCODE)" }

    $target = if ($ClientAlso) { "ALL_BUILD" } else { "skymp5-server" }
    Log "cmake build: cmake --build . --config $Configuration --target $target"
    & cmake --build . --config $Configuration --target $target
    if ($LASTEXITCODE -ne 0) { Fail "cmake build falhou (exit $LASTEXITCODE)" }

    $serverDist = Join-Path $BuildDir "dist\server"
    $clientDist = Join-Path $BuildDir "dist\client"
    Log "Server dist exists: $(Test-Path $serverDist)"
        Log "Client dist exists: $(Test-Path $clientDist)"

    # client-deps copies Fonts into dist/client/data (lowercase); ensure Data/Platform/Fonts exists
    $fontsSrc = Join-Path $Upstream "client-deps\common\Data\Platform\Fonts"
    $fontsDst = Join-Path $clientDist "Data\Platform\Fonts"
    if ((Test-Path $fontsSrc) -and (Test-Path $clientDist)) {
      New-Item -ItemType Directory -Force -Path $fontsDst | Out-Null
      Copy-Item (Join-Path $fontsSrc "*") $fontsDst -Force
      Log "Synced Platform Fonts -> $fontsDst"
    } elseif (-not (Test-Path $fontsSrc)) {
      Log "AVISO: client-deps Fonts ausente em $fontsSrc"
    }

    if (Test-Path $serverDist) {
      Get-ChildItem $serverDist -Recurse -File | Select-Object -First 40 FullName, Length |
        ForEach-Object { Log ("ARTIFACT " + $_.FullName + " (" + $_.Length + ")") }
    }

    Log "Build concluído."
  }
  finally {
    Pop-Location
  }
}
finally {
  Pop-Location
}

Write-Host "Relatório: $ReportPath"
