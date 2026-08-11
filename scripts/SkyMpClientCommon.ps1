# Shared helpers for SkyMP client install/uninstall (ASCII only).
# Dot-source from other scripts: . "$PSScriptRoot\SkyMpClientCommon.ps1"

$script:RepoRoot = Split-Path -Parent $PSScriptRoot

function Write-Utf8NoBom([string]$Path, [string]$Content) {
  $dir = Split-Path -Parent $Path
  if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $enc = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText($Path, $Content, $enc)
}

function Get-FileSha256([string]$Path) {
  return (Get-FileHash -Path $Path -Algorithm SHA256).Hash.ToUpperInvariant()
}

function Resolve-SkyrimPath {
  param([string]$Manual = "")
  $candidates = New-Object System.Collections.Generic.List[string]
  if ($Manual) { $candidates.Add($Manual.Trim()) }

  $launcherCfg = Join-Path $env:APPDATA "SkyrimRP\Launcher\config.json"
  if (Test-Path $launcherCfg) {
    try {
      $j = Get-Content $launcherCfg -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($j.SkyrimPath) { $candidates.Add([string]$j.SkyrimPath) }
    } catch {}
  }

  $steamRoots = New-Object System.Collections.Generic.HashSet[string] ([StringComparer]::OrdinalIgnoreCase)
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
  foreach ($fb in @(
      "C:\Program Files (x86)\Steam", "C:\Program Files\Steam",
      "D:\Steam", "D:\SteamLibrary", "E:\Steam", "E:\SteamLibrary"
    )) {
    if (Test-Path $fb) { [void]$steamRoots.Add($fb) }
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
    if ((Test-Path (Join-Path $c "SkyrimSE.exe")) -and
        (Test-Path (Join-Path $c "Data\Skyrim.esm")) -and
        (Test-Path (Join-Path $c "skse64_loader.exe"))) {
      return (Get-Item $c).FullName
    }
  }
  return $null
}

function Test-SafeRelativeDestination([string]$Rel) {
  if ([string]::IsNullOrWhiteSpace($Rel)) { return $false }
  if ([System.IO.Path]::IsPathRooted($Rel)) { return $false }
  if ($Rel -match '(^|[\\/])\.\.([\\/]|$)') { return $false }
  if ($Rel -match '^[a-zA-Z]:') { return $false }
  return $true
}

function Normalize-RelPath([string]$Rel) {
  return ($Rel -replace '/', '\').TrimStart('\')
}

function Get-PeMachineType([string]$Path) {
  # Returns x64, x86, unknown
  try {
    $fs = [System.IO.File]::OpenRead($Path)
    try {
      $br = New-Object System.IO.BinaryReader($fs)
      if ($br.ReadUInt16() -ne 0x5A4D) { return "unknown" }
      $fs.Seek(0x3C, 'Begin') | Out-Null
      $pe = $br.ReadInt32()
      $fs.Seek($pe, 'Begin') | Out-Null
      if ($br.ReadUInt32() -ne 0x4550) { return "unknown" }
      $machine = $br.ReadUInt16()
      if ($machine -eq 0x8664) { return "x64" }
      if ($machine -eq 0x14C) { return "x86" }
      return "unknown"
    } finally { $fs.Close() }
  } catch { return "unknown" }
}

function Get-FileVersionInfoSafe([string]$Path) {
  try {
    $vi = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($Path)
    return [pscustomobject]@{
      FileVersion = $vi.FileVersion
      ProductVersion = $vi.ProductVersion
      FileDescription = $vi.FileDescription
    }
  } catch {
    return [pscustomobject]@{ FileVersion = $null; ProductVersion = $null; FileDescription = $null }
  }
}

function Read-StagingManifest([string]$StagingPath) {
  $manifestPath = Join-Path $StagingPath "manifest.json"
  if (-not (Test-Path $manifestPath)) { throw "manifest.json ausente em $StagingPath" }
  $raw = Get-Content $manifestPath -Raw -Encoding UTF8
  $entries = $raw | ConvertFrom-Json
  if ($null -eq $entries) { throw "manifest.json vazio/invalido" }
  # Aceita array flat (legado) ou pacote oficial { files: [...] }
  if ($entries.PSObject.Properties.Name -contains "files") {
    return @($entries.files)
  }
  return @($entries)
}

function Test-StagingManifest {
  param(
    [string]$StagingPath,
    [object[]]$Entries
  )
  $stagingFull = (Get-Item $StagingPath).FullName.TrimEnd('\')
  $valid = 0; $invalidHash = @(); $missing = @(); $unsafe = @()
  $results = @()

  foreach ($e in $Entries) {
    $rel = Normalize-RelPath $e.relativeDestination
    $item = [ordered]@{
      relativeDestination = $rel
      status = "OK"
      detail = ""
      sizeExpected = [int64]$e.size
      sha256Expected = ([string]$e.sha256).ToUpperInvariant()
      required = [bool]$e.required
    }

    if (-not (Test-SafeRelativeDestination $rel)) {
      $item.status = "UNSAFE"; $item.detail = "destino inseguro"; $unsafe += $rel
      $results += [pscustomobject]$item; continue
    }

    $src = Join-Path $stagingFull $rel
    $srcFull = $null
    try { $srcFull = [System.IO.Path]::GetFullPath($src) } catch {
      $item.status = "UNSAFE"; $item.detail = "path invalido"; $unsafe += $rel
      $results += [pscustomobject]$item; continue
    }
    if (-not $srcFull.StartsWith($stagingFull, [StringComparison]::OrdinalIgnoreCase)) {
      $item.status = "UNSAFE"; $item.detail = "fora do staging"; $unsafe += $rel
      $results += [pscustomobject]$item; continue
    }
    if (-not (Test-Path $srcFull)) {
      $item.status = "MISSING"; $item.detail = "origem ausente"; $missing += $rel
      $results += [pscustomobject]$item; continue
    }

    $fi = Get-Item $srcFull
    $hash = Get-FileSha256 $srcFull
    if ($fi.Length -ne [int64]$e.size) {
      $item.status = "SIZE_MISMATCH"
      $item.detail = "size $($fi.Length) != $($e.size)"
      $invalidHash += $rel
    } elseif ($hash -ne ([string]$e.sha256).ToUpperInvariant()) {
      $item.status = "HASH_MISMATCH"
      $item.detail = "hash $hash"
      $invalidHash += $rel
    } else {
      $item.status = "OK"; $valid++
    }
    $item.actualSize = $fi.Length
    $item.actualSha256 = $hash
    $results += [pscustomobject]$item
  }

  return [pscustomobject]@{
    Total = $Entries.Count
    Valid = $valid
    InvalidHash = $invalidHash
    Missing = $missing
    Unsafe = $unsafe
    Results = $results
    Ok = ($invalidHash.Count -eq 0 -and $missing.Count -eq 0 -and $unsafe.Count -eq 0)
  }
}

function Get-ConflictPlan {
  param([string]$SkyrimPath, [object[]]$Entries, [string]$StagingPath)
  $plan = @()
  foreach ($e in $Entries) {
    $rel = Normalize-RelPath $e.relativeDestination
    $dest = Join-Path $SkyrimPath $rel
    $src = Join-Path $StagingPath $rel
    $srcHash = ([string]$e.sha256).ToUpperInvariant()
    if (-not (Test-Path $dest)) {
      $plan += [pscustomobject]@{ RelativePath = $rel; Class = "NEW"; DestHash = $null; SourceHash = $srcHash; DestExists = $false }
    } else {
      $dh = Get-FileSha256 $dest
      if ($dh -eq $srcHash) {
        $plan += [pscustomobject]@{ RelativePath = $rel; Class = "IDENTICAL"; DestHash = $dh; SourceHash = $srcHash; DestExists = $true }
      } else {
        $plan += [pscustomobject]@{ RelativePath = $rel; Class = "CONFLICT"; DestHash = $dh; SourceHash = $srcHash; DestExists = $true }
      }
    }
  }
  return $plan
}

function Test-SkyMpServerRunning {
  $metaPath = Join-Path $script:RepoRoot "runtime\server\skymp-server.meta.json"
  $pidPath = Join-Path $script:RepoRoot "runtime\server\skymp-server.pid"
  if (-not (Test-Path $pidPath)) { return [pscustomobject]@{ Ok = $false; Reason = "PID ausente" } }
  $pidVal = [int]((Get-Content $pidPath -Raw).Trim())
  try { $proc = Get-Process -Id $pidVal -ErrorAction Stop } catch {
    return [pscustomobject]@{ Ok = $false; Reason = "PID $pidVal inativo" }
  }
  if ($proc.ProcessName -ne "node") {
    return [pscustomobject]@{ Ok = $false; Reason = "PID nao e node ($($proc.ProcessName))" }
  }
  $gamePort = 7777
  try {
    $ss = Join-Path $script:RepoRoot "upstream\skymp\build\dist\server\server-settings.json"
    if (Test-Path $ss) {
      $cfg = Get-Content $ss -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($cfg.port) { $gamePort = [int]$cfg.port }
    }
  } catch {}
  $uiPort = if ($gamePort -eq 7777) { 3000 } else { $gamePort + 1 }
  $udp = netstat -ano | Select-String ("UDP\s+0\.0\.0\.0:{0}" -f $gamePort) | Select-String "$pidVal"
  $tcpUi = $false
  try {
    $c = New-Object System.Net.Sockets.TcpClient
    $iar = $c.BeginConnect("127.0.0.1", $uiPort, $null, $null)
    $ok = $iar.AsyncWaitHandle.WaitOne(1500, $false)
    $tcpUi = $ok -and $c.Connected
    $c.Close()
  } catch {}
  return [pscustomobject]@{
    Ok = $true
    Pid = $pidVal
    GamePort = $gamePort
    UiPort = $uiPort
    Udp7777 = [bool]$udp
    TcpUi3000 = $tcpUi
    UdpGame = [bool]$udp
    TcpUi = $tcpUi
    ProcessName = $proc.ProcessName
  }
}

function Get-InstallStatePath { Join-Path $script:RepoRoot "runtime\client-install-state.json" }
