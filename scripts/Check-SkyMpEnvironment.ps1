<#
.SYNOPSIS
  Verifica o ambiente para compilar/rodar SkyMP (sem instalar nada).

.PARAMETER SkyrimPath
  Caminho manual da instalação do Skyrim Special Edition.
#>
[CmdletBinding()]
param(
  [string]$SkyrimPath = ""
)

$ErrorActionPreference = "Continue"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$Upstream = Join-Path $RepoRoot "upstream\skymp"

function Write-Check {
  param([string]$Name, [ValidateSet("OK","AVISO","ERRO")][string]$Status, [string]$Detail)
  $color = switch ($Status) { "OK" { "Green" } "AVISO" { "Yellow" } "ERRO" { "Red" } }
  Write-Host ("{0}: {1} - {2}" -f $Name, $Status, $Detail) -ForegroundColor $color
}

Write-Host "=== Check-SkyMpEnvironment ===" -ForegroundColor Cyan
Write-Host "Repo: $Upstream"
Write-Host ""

# Requisitos documentados (CONTRIBUTING.md / CMakeLists.txt)
$Req = @{
  NodeMajorPreferred = 17
  CMakeMin = [version]"3.19"
  PythonPreferred = "3.9"
  VsYear = 2022
  DiskGb = 22
}

# Windows
$os = [System.Environment]::OSVersion.VersionString
$arch = $env:PROCESSOR_ARCHITECTURE
if ($arch -eq "AMD64") {
  Write-Check "Windows" "OK" "$os ($arch)"
} else {
  Write-Check "Windows" "ERRO" "Arquitetura $arch - SkyMP Windows espera x64"
}

# Git
try {
  $git = (git --version) 2>$null
  Write-Check "Git" "OK" $git
} catch {
  Write-Check "Git" "ERRO" "Não encontrado. Instale: https://git-scm.com/download/win"
}

# CMake
try {
  $cmakeLine = (cmake --version 2>$null | Select-Object -First 1)
  if ($cmakeLine -match "(\d+\.\d+\.\d+)") {
    $cv = [version]$Matches[1]
    if ($cv -ge $Req.CMakeMin) {
      Write-Check "CMake" "OK" "$cv (requerido >= $($Req.CMakeMin))"
    } else {
      Write-Check "CMake" "ERRO" "$cv - requerido >= $($Req.CMakeMin). https://cmake.org/download/"
    }
  } else {
    Write-Check "CMake" "AVISO" $cmakeLine
  }
} catch {
  Write-Check "CMake" "ERRO" "Não encontrado. Requerido >= 3.19 - https://cmake.org/download/"
}

# Visual Studio / Build Tools 2022 + C++
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
if (Test-Path $vswhere) {
  $vsJson = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -format json 2>$null | ConvertFrom-Json
  if ($null -eq $vsJson -or @($vsJson).Count -eq 0) {
    Write-Check "Visual Studio C++" "ERRO" "Workload VC++ Tools x64 não encontrado. Instale VS 2022 com Desktop development with C++ / Build Tools."
  } else {
    $vs = @($vsJson)[0]
    $name = $vs.displayName
    $ver = $vs.installationVersion
    if ($ver -like "17.*") {
      Write-Check "Visual Studio C++" "OK" "$name ($ver) - gerador Visual Studio 17 2022"
    } else {
      Write-Check "Visual Studio C++" "ERRO" "$name ($ver) - CMake exige Visual Studio 17 2022"
    }
  }
} else {
  Write-Check "Visual Studio C++" "ERRO" "vswhere ausente. Instale Visual Studio 2022 Build Tools."
}

# cl.exe
$cl = Get-Command cl.exe -ErrorAction SilentlyContinue
if ($cl) {
  Write-Check "Compilador C++" "OK" $cl.Source
} else {
  # Still OK if VS is installed - cl may need vcvars
  Write-Check "Compilador C++" "AVISO" "cl.exe não está no PATH (normal fora do Developer Prompt). Use o gerador VS 2022 do CMake."
}

# Windows SDK
$sdkRoot = "${env:ProgramFiles(x86)}\Windows Kits\10\Include"
if (Test-Path $sdkRoot) {
  $latest = Get-ChildItem $sdkRoot -Directory | Sort-Object Name | Select-Object -Last 1
  Write-Check "Windows SDK" "OK" $latest.Name
} else {
  Write-Check "Windows SDK" "ERRO" "Windows 10/11 SDK não encontrado. Instale via Visual Studio Installer."
}

# Node
try {
  $nodeVer = (node --version).TrimStart("v")
  $major = [int]($nodeVer.Split(".")[0])
  if ($major -eq $Req.NodeMajorPreferred) {
    Write-Check "Node.js" "OK" $nodeVer
  } elseif ($major -ge 16) {
    Write-Check "Node.js" "AVISO" "$nodeVer - CONTRIBUTING recomenda 17.x (pode funcionar)"
  } else {
    Write-Check "Node.js" "ERRO" "$nodeVer - muito antigo. https://nodejs.org/"
  }
} catch {
  Write-Check "Node.js" "ERRO" "Não encontrado. Requerido ~17.x - https://nodejs.org/"
}

# npm
try {
  Write-Check "npm" "OK" (npm --version)
} catch {
  Write-Check "npm" "ERRO" "Não encontrado (vem com Node.js)"
}

# Yarn (gerenciador usado pelo repo)
try {
  Write-Check "Yarn" "OK" (yarn --version)
} catch {
  Write-Check "Yarn" "ERRO" "Não encontrado. Requerido pelo CMake (yarn.cmake). Instale: npm install --global yarn"
}

# pnpm
$pnpm = Get-Command pnpm -ErrorAction SilentlyContinue
if ($pnpm) {
  Write-Check "pnpm" "AVISO" "Presente, mas o SkyMP usa Yarn - ignore pnpm para este build"
}

# Python
try {
  $py = (python --version 2>&1).ToString()
  if ($py -match "3\.9\.") {
    Write-Check "Python" "OK" $py
  } elseif ($py -match "3\.\d+") {
    Write-Check "Python" "AVISO" "$py - CONTRIBUTING recomenda 3.9.x"
  } else {
    Write-Check "Python" "AVISO" $py
  }
} catch {
  Write-Check "Python" "ERRO" "Não encontrado. Requerido 3.9.x - https://www.python.org/downloads/windows/"
}

# .NET (launcher + possível uso no ecossistema)
try {
  Write-Check ".NET SDK" "OK" (dotnet --version)
} catch {
  Write-Check ".NET SDK" "AVISO" "Não encontrado (não listado como requisito direto do SkyMP server)"
}

# Disk
$drive = (Get-Item $RepoRoot).PSDrive.Name
$freeGb = [math]::Round((Get-PSDrive $drive).Free / 1GB, 1)
if ($freeGb -ge $Req.DiskGb) {
  Write-Check "Espaço livre" "OK" "${freeGb} GB em ${drive}: (recomendado >= $($Req.DiskGb) GB)"
} else {
  Write-Check "Espaço livre" "ERRO" "${freeGb} GB em ${drive}: - CONTRIBUTING estima ~$($Req.DiskGb) GB"
}

# Upstream
if (Test-Path (Join-Path $Upstream ".git")) {
  Push-Location $Upstream
  $branch = (git rev-parse --abbrev-ref HEAD)
  $sha = (git rev-parse --short HEAD)
  Pop-Location
  Write-Check "Upstream skymp" "OK" "$branch @$sha"
} else {
  Write-Check "Upstream skymp" "ERRO" "Clone ausente em upstream/skymp"
}

# Skyrim detection
function Find-SkyrimPath {
  param([string]$Manual)
  $candidates = New-Object System.Collections.Generic.List[string]
  if ($Manual) { $candidates.Add($Manual) }

  $launcherCfg = Join-Path $env:APPDATA "SkyrimRP\Launcher\config.json"
  if (Test-Path $launcherCfg) {
    try {
      $j = Get-Content $launcherCfg -Raw | ConvertFrom-Json
      if ($j.SkyrimPath) { $candidates.Add([string]$j.SkyrimPath) }
    } catch {}
  }

  $steamRoots = New-Object System.Collections.Generic.HashSet[string]
  foreach ($p in @(
      "HKLM:\SOFTWARE\WOW6432Node\Valve\Steam",
      "HKLM:\SOFTWARE\Valve\Steam",
      "HKCU:\SOFTWARE\Valve\Steam"
    )) {
    try {
      $ip = (Get-ItemProperty $p -ErrorAction SilentlyContinue).InstallPath
      if (-not $ip) { $ip = (Get-ItemProperty $p -ErrorAction SilentlyContinue).SteamPath }
      if ($ip) { [void]$steamRoots.Add(($ip -replace "/", "\").TrimEnd("\")) }
    } catch {}
  }
  foreach ($fallback in @(
      "C:\Program Files (x86)\Steam",
      "C:\Program Files\Steam",
      "D:\Steam", "D:\SteamLibrary",
      "E:\Steam", "E:\SteamLibrary"
    )) {
    if (Test-Path $fallback) { [void]$steamRoots.Add($fallback) }
  }

  foreach ($root in $steamRoots) {
    $vdf = Join-Path $root "steamapps\libraryfolders.vdf"
    $libs = New-Object System.Collections.Generic.List[string]
    $libs.Add($root)
    if (Test-Path $vdf) {
      foreach ($line in Get-Content $vdf) {
        if ($line -match '"path"\s+"([^"]+)"') {
          $libs.Add(($Matches[1] -replace "\\\\", "\"))
        }
      }
    }
    foreach ($lib in $libs) {
      $candidates.Add((Join-Path $lib "steamapps\common\Skyrim Special Edition"))
    }
  }

  foreach ($c in ($candidates | Select-Object -Unique)) {
    if (-not $c) { continue }
    $exe = Join-Path $c "SkyrimSE.exe"
    $esm = Join-Path $c "Data\Skyrim.esm"
    if ((Test-Path $exe) -and (Test-Path $esm)) { return $c }
  }
  return $null
}

$found = Find-SkyrimPath -Manual $SkyrimPath
if ($found) {
  Write-Check "Skyrim SE" "OK" $found
  Write-Check "SkyrimSE.exe" "OK" (Join-Path $found "SkyrimSE.exe")
  Write-Check "Data/" "OK" (Join-Path $found "Data")
  Write-Host ""
  Write-Host "SKYRIM_PATH=$found"
} else {
  Write-Check "Skyrim SE" "ERRO" "Não encontrado. Passe -SkyrimPath `"D:\SteamLibrary\steamapps\common\Skyrim Special Edition`""
}

Write-Host ""
Write-Host "Concluído. Nenhuma ferramenta foi instalada por este script."
