#Requires -Version 5.1
<#
.SYNOPSIS
  Gera index.html do feed com Launcher + pacote completo do cliente (instalacao manual).
#>
param(
  [Parameter(Mandatory = $true)][string]$OutputPath,
  [Parameter(Mandatory = $true)][string]$SetupHref,
  [string]$SetupLabel = "Baixar Launcher",
  [string]$LauncherVersion = "",
  [string]$Channel = "beta",
  [string]$Title = "Crows RP",
  [string]$ClientPackageJson = "",
  [string]$ClientHrefPrefix = "/client"
)

$ErrorActionPreference = "Stop"

$clientVersion = ""
$clientHref = ""
$clientLatestHref = ""
$clientSizeMb = ""

if (-not $ClientPackageJson) {
  $repoRoot = Split-Path -Parent $PSScriptRoot
  $ClientPackageJson = Join-Path $repoRoot "runtime\update-feed\client\package.json"
}

if (Test-Path $ClientPackageJson) {
  $pkg = Get-Content $ClientPackageJson -Raw | ConvertFrom-Json
  if ($pkg.fileName) {
    $clientVersion = [string]$pkg.version
    $prefix = $ClientHrefPrefix.TrimEnd('/')
    $clientHref = "$prefix/$($pkg.fileName)"
    $clientLatestHref = "$prefix/crows-rp-client-latest.zip"
    if ($pkg.size -gt 0) {
      $clientSizeMb = "{0:N0} MB" -f ([double]$pkg.size / 1MB)
    }

    # Mantem alias estavel latest.zip ao lado do package.json
    $clientDir = Split-Path -Parent $ClientPackageJson
    $srcZip = Join-Path $clientDir $pkg.fileName
    $latestZip = Join-Path $clientDir "crows-rp-client-latest.zip"
    if ((Test-Path $srcZip) -and (
        -not (Test-Path $latestZip) -or
        (Get-Item $srcZip).Length -ne (Get-Item $latestZip).Length -or
        (Get-Item $srcZip).LastWriteTimeUtc -gt (Get-Item $latestZip).LastWriteTimeUtc
      )) {
      Copy-Item $srcZip $latestZip -Force
    }
  }
}

$sizeNote = if ($clientSizeMb) { $clientSizeMb } else { "~150 MB" }

$clientSection = ""
if ($clientLatestHref) {
  $clientSection = @"
    <section class="card">
      <h2>Pacote completo do cliente</h2>
      <p class="lead">Todos os arquivos necessarios para rodar (SKSE, Platform, skymp5-client, UI, plugins). Use se o launcher nao baixar sozinho.</p>
      <a class="btn btn-primary" href="$clientLatestHref">Baixar pacote completo $clientVersion</a>
      <p class="meta">Zip unico · $sizeNote · tambem em <a class="inline" href="$clientHref">$([System.IO.Path]::GetFileName($clientHref))</a></p>
      <ol class="steps">
        <li>Baixe o zip acima.</li>
        <li>Abra a pasta do <strong>Skyrim Special Edition</strong> (onde esta o <code>SkyrimSE.exe</code>).</li>
        <li>Extraia o zip <strong>dentro dessa pasta</strong> (nao crie subpasta). Confirme sobrescrever.</li>
        <li>Confira se existem:
          <ul>
            <li><code>skse64_loader.exe</code> na raiz</li>
            <li><code>Data\Platform\Plugins\skymp5-client.js</code></li>
            <li><code>Data\Platform\Plugins\crows-ui-client.js</code></li>
            <li><code>Data\SKSE\Plugins\SkyrimPlatform.dll</code></li>
            <li><code>Data\SKSE\Plugins\MpClientPlugin.dll</code></li>
          </ul>
        </li>
        <li>Abra o launcher e clique em JOGAR.</li>
      </ol>
    </section>
"@
}

$verBits = @()
if ($LauncherVersion) { $verBits += "launcher $LauncherVersion" }
if ($clientVersion) { $verBits += "cliente $clientVersion" }
$verBits += "canal $Channel"
$verBits += "Windows"
$small = ($verBits -join " · ")

$html = @"
<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>$Title</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      font-family: Segoe UI, system-ui, sans-serif;
      background: #0d0c0b;
      color: #e8e0d4;
      padding: 1.5rem 0;
    }
    main {
      width: min(36rem, calc(100% - 2rem));
      display: grid;
      gap: 1rem;
    }
    h1 {
      margin: 0;
      font-size: 1.7rem;
      letter-spacing: .08em;
      text-align: center;
    }
    .intro {
      margin: 0;
      text-align: center;
      color: #b7aa98;
      line-height: 1.45;
    }
    .card {
      padding: 1.35rem 1.4rem 1.45rem;
      border: 1px solid #3a3228;
      background: #161310;
      text-align: left;
    }
    .card h2 {
      margin: 0 0 .45rem;
      font-size: 1.05rem;
      letter-spacing: .04em;
      text-transform: uppercase;
      color: #e8e0d4;
    }
    .lead { margin: 0 0 1rem; color: #b7aa98; line-height: 1.45; font-size: .95rem; }
    .meta { margin: .7rem 0 0; color: #7d7366; font-size: .85rem; }
    a.inline { color: #c9b79a; }
    .steps {
      margin: 1rem 0 0;
      padding-left: 1.2rem;
      color: #cfc4b4;
      line-height: 1.5;
      font-size: .92rem;
    }
    .steps li { margin: .35rem 0; }
    .steps ul { margin: .35rem 0 0; padding-left: 1.1rem; color: #9a8f7f; }
    .steps code {
      font-family: Consolas, ui-monospace, monospace;
      font-size: .84em;
      color: #e2d6c4;
    }
    a.btn {
      display: block;
      width: 100%;
      padding: .9rem 1.2rem;
      background: #8b1e1e;
      color: #fff;
      text-decoration: none;
      font-weight: 600;
      text-align: center;
    }
    a.btn:hover { background: #a32626; }
    a.btn-primary { background: #8b1e1e; }
    a.btn-secondary { background: #3a3228; }
    a.btn-secondary:hover { background: #4a4034; }
    small.foot {
      display: block;
      text-align: center;
      color: #7d7366;
      margin-top: .25rem;
    }
  </style>
</head>
<body>
  <main>
    <h1>CROWS RP</h1>
    <p class="intro">Instale o launcher. Se o cliente nao baixar sozinho, use o pacote completo abaixo e extraia na pasta do Skyrim.</p>

    <section class="card">
      <h2>1. Launcher</h2>
      <p class="lead">Instala o launcher beta e recebe atualizacoes deste servidor.</p>
      <a class="btn btn-secondary" href="$SetupHref">$SetupLabel</a>
    </section>

$clientSection

    <small class="foot">$small</small>
  </main>
</body>
</html>
"@

$dir = Split-Path -Parent $OutputPath
if ($dir) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
$utf8 = New-Object System.Text.UTF8Encoding $false
[System.IO.File]::WriteAllText($OutputPath, $html, $utf8)
Write-Host "OK index: $OutputPath"
if ($clientLatestHref) { Write-Host "  client-latest: $clientLatestHref (v$clientVersion)" }
