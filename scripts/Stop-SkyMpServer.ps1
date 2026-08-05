<#
.SYNOPSIS
  Encerra apenas o processo do servidor SkyMP iniciado por Start-SkyMpServer.ps1.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$RuntimeServer = Join-Path $RepoRoot "runtime\server"
$PidFile = Join-Path $RuntimeServer "skymp-server.pid"
$MetaFile = Join-Path $RuntimeServer "skymp-server.meta.json"

if (-not (Test-Path $PidFile)) {
  Write-Host "Nenhum PID salvo em $PidFile"
  exit 0
}

$pidValue = [int]((Get-Content $PidFile -Raw).Trim())
$meta = $null
if (Test-Path $MetaFile) {
  $meta = Get-Content $MetaFile -Raw | ConvertFrom-Json
}

try {
  $proc = Get-Process -Id $pidValue -ErrorAction Stop
} catch {
  Write-Host "PID $pidValue não está em execução. Limpando arquivos."
  Remove-Item $PidFile, $MetaFile -Force -ErrorAction SilentlyContinue
  exit 0
}

# Validar que ainda é o processo esperado (node) e, se possível, o mesmo start time
if ($proc.ProcessName -ne "node") {
  Write-Error "PID $pidValue é '$($proc.ProcessName)', não 'node'. Abortando por segurança."
  exit 2
}

if ($meta -and $meta.StartTime) {
  try {
    $saved = [datetime]::Parse($meta.StartTime)
    if ([math]::Abs(($proc.StartTime - $saved).TotalSeconds) -gt 3) {
      Write-Error "StartTime do PID $pidValue não confere com o meta. Abortando."
      exit 2
    }
  } catch {}
}

Write-Host "Encerrando PID $pidValue ($($proc.ProcessName))..."
Stop-Process -Id $pidValue -Force
Remove-Item $PidFile, $MetaFile -Force -ErrorAction SilentlyContinue
Write-Host "Servidor encerrado."
exit 0
