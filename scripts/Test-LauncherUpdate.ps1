#Requires -Version 5.1
<#
.SYNOPSIS
  Empacota 0.1.0 e 0.1.1 no canal beta e sobe um feed HTTP na porta 8090
  (bind 0.0.0.0 — acessível via IP público 152.243.189.244:8090).

  Fluxo:
    1) Pack 0.1.0 → instalar Setup
    2) Pack 0.1.1 no mesmo output/feed
    3) Abrir launcher instalado → deve detectar 0.1.1
#>
param(
  [string]$Channel = "beta",
  [int]$Port = 8090,
  [string]$FromVersion = "0.1.0",
  [string]$ToVersion = "0.1.1"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$FeedRoot = Join-Path $RepoRoot "runtime\update-feed"
$ChannelFeed = Join-Path $FeedRoot $Channel

Write-Host "== 1) Empacotar $FromVersion =="
& (Join-Path $PSScriptRoot "Pack-Launcher.ps1") -Version $FromVersion -Channel $Channel

Write-Host "== 2) Empacotar $ToVersion (mesmo feed) =="
# Mantém releases anteriores no output do canal para deltas
$ReleaseDir = Join-Path $RepoRoot "artifacts\launcher\releases\$Channel"
& (Join-Path $PSScriptRoot "Publish-Launcher.ps1") -Version $ToVersion

dotnet tool update -g vpk --version 1.2.0 2>$null
if ($LASTEXITCODE -ne 0) { dotnet tool install -g vpk --version 1.2.0 }

$PublishDir = Join-Path $RepoRoot "artifacts\launcher\publish"
vpk pack `
  --packId SkyrimRP.Launcher `
  --packVersion $ToVersion `
  --packDir $PublishDir `
  --mainExe SkyrimRPLauncher.exe `
  --channel $Channel `
  --outputDir $ReleaseDir

New-Item -ItemType Directory -Force -Path $ChannelFeed | Out-Null
Copy-Item -Path (Join-Path $ReleaseDir "*") -Destination $ChannelFeed -Recurse -Force

# Feed HTTP simples servindo runtime/update-feed (pai do canal)
# Velopack procura releases.{channel}.json na raiz do UpdateSource.
# Nosso UpdateSource padrão é http://152.243.189.244:8090 — copie releases.* para a raiz do feed.
Copy-Item -Path (Join-Path $ChannelFeed "releases.$Channel.json") -Destination (Join-Path $FeedRoot "releases.$Channel.json") -Force -ErrorAction SilentlyContinue
Get-ChildItem $ChannelFeed -File | ForEach-Object {
  Copy-Item $_.FullName -Destination (Join-Path $FeedRoot $_.Name) -Force
}

Write-Host "== 3) Servidor HTTP :$Port (0.0.0.0) =="
Write-Host "Feed: $FeedRoot"
Write-Host "URL pública: http://152.243.189.244:$Port"
Write-Host "Instale o Setup de $FromVersion, depois deixe este servidor rodando e abra o app."

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://+:$Port/")
try {
  $listener.Start()
} catch {
  Write-Host "Falha ao bind 0.0.0.0:$Port — tente como Admin ou use http://127.0.0.1:$Port/"
  $listener = New-Object System.Net.HttpListener
  $listener.Prefixes.Add("http://127.0.0.1:$Port/")
  $listener.Start()
}

Write-Host "Servindo... Ctrl+C para parar."
while ($listener.IsListening) {
  $ctx = $listener.GetContext()
  $path = $ctx.Request.Url.LocalPath.TrimStart('/').Replace('/', [IO.Path]::DirectorySeparatorChar)
  if ([string]::IsNullOrWhiteSpace($path)) { $path = "releases.$Channel.json" }
  $file = Join-Path $FeedRoot $path
  if (Test-Path $file -PathType Leaf) {
    $bytes = [IO.File]::ReadAllBytes($file)
    $ctx.Response.StatusCode = 200
    $ctx.Response.ContentLength64 = $bytes.Length
    $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
  } else {
    $ctx.Response.StatusCode = 404
  }
  $ctx.Response.OutputStream.Close()
}
