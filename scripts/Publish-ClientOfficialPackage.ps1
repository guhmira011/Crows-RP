#Requires -Version 5.1
<#
.SYNOPSIS
  Gera o pacote oficial do cliente a partir do staging (ou pasta informada),
  regenera manifest.json EXCLUSIVAMENTE do disco final, valida, zipa e publica
  em runtime/update-feed/client/ (feed HTTP :8090/client/).

  Pipeline: staging -> content -> manifest(do disco) -> validate -> zip -> feed
  NUNCA gerar manifesto a partir de build/dist isolado.
#>
param(
  [string]$SourcePath = "",
  [string]$Version = "1.0.0",
  [string]$SkympCommit = "2d1ead30a7f1a40b5e0b90cc6f0a0a62dbeeb418",
  [string]$OutputDir = "",
  [string]$FeedDir = "",
  [string]$DistClient = "",
  [switch]$AlsoSyncLocalAppData,
  [switch]$SkipDistMatchCheck
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
if (-not $SourcePath) { $SourcePath = Join-Path $RepoRoot "runtime\client-staging" }
if (-not $OutputDir) { $OutputDir = Join-Path $RepoRoot "artifacts\client-package" }
if (-not $FeedDir) { $FeedDir = Join-Path $RepoRoot "runtime\update-feed\client" }
if (-not $DistClient) {
  $DistClient = Join-Path $RepoRoot "upstream\skymp\build\dist\client"
}

if (-not (Test-Path $SourcePath)) { throw "Source ausente: $SourcePath" }

# Gate: Platform runtime do pacote DEVE ser da mesma build que o dist (mesmo commit).
# Misturar Impl/DLL antigos com client novo quebra Game.getModCount / load order.
if (-not $SkipDistMatchCheck) {
  $platformPairs = @(
    "Data\SKSE\Plugins\SkyrimPlatform.dll",
    "Data\Platform\Distribution\RuntimeDependencies\SkyrimPlatformImpl.dll",
    "Data\Platform\Modules\skyrimPlatform.ts"
  )
  if (-not (Test-Path $DistClient)) {
    throw "Dist client ausente ($DistClient). Compile ou use -SkipDistMatchCheck."
  }
  foreach ($rel in $platformPairs) {
    $a = Join-Path $SourcePath $rel
    $b = Join-Path $DistClient $rel
    if (-not (Test-Path $a)) { throw "Pacote incompleto: falta $rel em $SourcePath" }
    if (-not (Test-Path $b)) { throw "Dist incompleto: falta $rel em $DistClient" }
    $ha = (Get-FileHash $a -Algorithm SHA256).Hash
    $hb = (Get-FileHash $b -Algorithm SHA256).Hash
    if ($ha -ne $hb) {
      throw @"
MISMATCH de runtime Platform (build diferente do client):
  $rel
  staging: $ha
  dist:    $hb
Rode: .\scripts\Sync-SkyMpClientRuntimeFromDist.ps1
depois reaplique Patch-SkyMpClientAuthBypass.ps1 + Patch-SkyMpClientHudRelay.ps1
"@
    }
  }
  Write-Host "OK: Platform DLL/Impl/Modules alinhados com dist (mesma build)"
}

$content = Join-Path $OutputDir "content"
$bootstrapSrc = Join-Path $RepoRoot "integration\skymp-auth\client-plugin\skyrp-auth-bootstrap.js"
$crowsUiPlugin = Join-Path $RepoRoot "integration\skymp-ui\dist\client\crows-ui-client.js"
$crowsUiHudJs = Join-Path $RepoRoot "integration\skymp-ui\dist\ui\crows-hud.js"
$crowsUiHudCss = Join-Path $RepoRoot "integration\skymp-ui\dist\ui\crows-hud.css"
$crowsUiFeatures = Join-Path $RepoRoot "integration\skymp-ui\client\features.json"

Write-Host "Source: $SourcePath"
Write-Host "Content: $content"

if (Test-Path $OutputDir) {
  if (Test-Path $content) { Remove-Item $content -Recurse -Force }
}
New-Item -ItemType Directory -Force -Path $content | Out-Null

robocopy $SourcePath $content /E /NFL /NDL /NJH /NJS /nc /ns /np | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy falhou: $LASTEXITCODE" }

$pluginExample = Join-Path $content "Data\Platform\plugin-example"
if (Test-Path $pluginExample) {
  Remove-Item $pluginExample -Recurse -Force
  Write-Host "Removido Data/Platform/plugin-example (nao distribuido)"
}

# Pacote de CLIENTES: PluginsDev deve existir VAZIA (DirectoryMonitor do Platform).
# Nunca distribuir .js/.txt de desenvolvimento em PluginsDev — só Data/Platform/Plugins.
$pluginsDevDir = Join-Path $content "Data\Platform\PluginsDev"
New-Item -ItemType Directory -Force -Path $pluginsDevDir | Out-Null
Get-ChildItem -Path $pluginsDevDir -File -ErrorAction SilentlyContinue | ForEach-Object {
  Remove-Item $_.FullName -Force
  Write-Host "Removido PluginsDev/$($_.Name) (pacote de clientes usa so Plugins/)"
}
$srcPluginsDev = Join-Path $SourcePath "Data\Platform\PluginsDev"
if (Test-Path $srcPluginsDev) {
  Get-ChildItem -Path $srcPluginsDev -File -ErrorAction SilentlyContinue | ForEach-Object {
    Remove-Item $_.FullName -Force
    Write-Host "Removido staging PluginsDev/$($_.Name)"
  }
}

# Nunca distribuir backups do client JS — Platform pode carregar nomes com ".js" no meio
# (ex.: skymp5-client.js.bak-...) e a mensagem single-player antiga volta.
$pluginsDir = Join-Path $content "Data\Platform\Plugins"
if (Test-Path $pluginsDir) {
  Get-ChildItem -Path $pluginsDir -File -ErrorAction SilentlyContinue | Where-Object {
    $_.Name -match '\.bak' -or
    ($_.Name -like 'skymp5-client.js*' -and $_.Name -ne 'skymp5-client.js')
  } | ForEach-Object {
    Remove-Item $_.FullName -Force
    Write-Host "Removido backup/plugin extra: Plugins/$($_.Name)"
  }
}

$oldMan = Join-Path $content "manifest.json"
if (Test-Path $oldMan) { Remove-Item $oldMan -Force }

# Papyrus: copiar TODOS os .pex do vendor (espelho do host que funciona).
# Sem o corpus completo o cliente remoto crasha/quebra no load mesmo com os 12 do Platform.
$pexVendorCandidates = @(
  (Join-Path $RepoRoot "integration\client-assets\papyrus-pex"),
  (Join-Path $RepoRoot "runtime\client-assets\papyrus-pex")
)
$pexVendor = $pexVendorCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $pexVendor) {
  throw "Pasta de Papyrus ausente (integration/client-assets/papyrus-pex)"
}
$pexDest = Join-Path $content "Data\Scripts"
New-Item -ItemType Directory -Force -Path $pexDest | Out-Null
$vendorFiles = Get-ChildItem $pexVendor -Filter "*.pex" -File
if ($vendorFiles.Count -lt 12) {
  throw "Vendor Papyrus incompleto ($($vendorFiles.Count) arquivos). Espelhe Data/Scripts/*.pex do host em integration/client-assets/papyrus-pex"
}
foreach ($f in $vendorFiles) {
  Copy-Item $f.FullName (Join-Path $pexDest $f.Name) -Force
}
$requiredPex = @(
  "Actor.pex","ActorBase.pex","Cell.pex","ColorForm.pex","Enchantment.pex",
  "Form.pex","HeadPart.pex","ObjectReference.pex","Potion.pex","Race.pex",
  "TESModPlatform.pex","WorldSpace.pex"
)
foreach ($pex in $requiredPex) {
  if (-not (Test-Path (Join-Path $pexDest $pex))) {
    throw "Papyrus obrigatorio ausente no pacote: Data/Scripts/$pex"
  }
}
Write-Host ("Incluidos {0} .pex em Data/Scripts (vendor={1})" -f $vendorFiles.Count, $pexVendor)

if (Test-Path $bootstrapSrc) {
  $bootDest = Join-Path $content "Data\Platform\Plugins\skyrp-auth-bootstrap.js"
  New-Item -ItemType Directory -Force -Path (Split-Path $bootDest) | Out-Null
  Copy-Item $bootstrapSrc $bootDest -Force
  Write-Host "Incluido skyrp-auth-bootstrap.js"
}

$dungeonCleaner = Join-Path $RepoRoot "integration\crows-dungeons\client\crows-dungeon-cleaner.js"
if (Test-Path $dungeonCleaner) {
  $dcDest = Join-Path $content "Data\Platform\Plugins\crows-dungeon-cleaner.js"
  New-Item -ItemType Directory -Force -Path (Split-Path $dcDest) | Out-Null
  Copy-Item $dungeonCleaner $dcDest -Force
  Write-Host "Incluido crows-dungeon-cleaner.js"
}

$partyFf = Join-Path $RepoRoot "integration\crows-party\crows-party-ff.js"
if (Test-Path $partyFf) {
  $ffDest = Join-Path $content "Data\Platform\Plugins\crows-party-ff.js"
  New-Item -ItemType Directory -Force -Path (Split-Path $ffDest) | Out-Null
  Copy-Item $partyFf $ffDest -Force
  Write-Host "Incluido crows-party-ff.js"
}

if ((Test-Path $crowsUiPlugin) -and (Test-Path $crowsUiHudJs) -and (Test-Path $crowsUiHudCss)) {
  $plugDest = Join-Path $content "Data\Platform\Plugins\crows-ui-client.js"
  $uiDir = Join-Path $content "Data\Platform\UI\crows"
  New-Item -ItemType Directory -Force -Path (Split-Path $plugDest) | Out-Null
  New-Item -ItemType Directory -Force -Path $uiDir | Out-Null
  Copy-Item $crowsUiPlugin $plugDest -Force
  Copy-Item $crowsUiHudJs (Join-Path $uiDir "crows-hud.js") -Force
  Copy-Item $crowsUiHudCss (Join-Path $uiDir "crows-hud.css") -Force
  if (Test-Path $crowsUiFeatures) {
    # Fora de Plugins/: o Platform tenta executar .json como plugin ("unprocessed file")
    Copy-Item $crowsUiFeatures (Join-Path $uiDir "crows-ui-features.json") -Force
    $staleFeatures = Join-Path $content "Data\Platform\Plugins\crows-ui-features.json"
    if (Test-Path $staleFeatures) { Remove-Item $staleFeatures -Force }
  }
  Write-Host "Incluido Crows UI HUD (plugin + UI/crows)"
} else {
  Write-Host "AVISO: skymp-ui dist ausente - rode Build-SkyMpUi.ps1 antes do publish"
}

$meta = @{}
$srcMan = Join-Path $SourcePath "manifest.json"
if (Test-Path $srcMan) {
  $entries = Get-Content $srcMan -Raw -Encoding UTF8 | ConvertFrom-Json
  $list = if ($entries.files) { @($entries.files) } else { @($entries) }
  foreach ($e in $list) {
    $key = (([string]$e.relativeDestination) -replace '/', '\').ToLowerInvariant()
    $meta[$key] = $e
  }
}

$portable = @()
Get-ChildItem -Path $content -Recurse -File | ForEach-Object {
  $rel = $_.FullName.Substring($content.Length).TrimStart('\')
  if ($rel -ieq 'manifest.json' -or $rel -ieq 'package-meta.json') { return }
  $key = $rel.ToLowerInvariant()
  $e = $meta[$key]
  $hash = (Get-FileHash -Path $_.FullName -Algorithm SHA256).Hash.ToUpperInvariant()
  $relPosix = ($rel -replace '\\', '/')
  $isSkse = $relPosix -match '^skse64_'
  $isAddressLib = $relPosix -match '(?i)Data/SKSE/Plugins/versionlib-.*\.bin$'
  $required = if ($null -ne $e -and $null -ne $e.required) { [bool]$e.required } else {
    $isSkse -or $isAddressLib -or ($rel -match '\\(SKSE\\Plugins\\|Platform\\Plugins\\)|SkyrimPlatform|MpClient|skymp5-client\.js$')
  }
  $isDynamicSettings = $relPosix -ieq 'Data/Platform/Plugins/skymp5-client-settings.txt'
  $purposeDefault = if ($isSkse) { "skse" } elseif ($isAddressLib) { "address-library" } elseif ($null -ne $e -and $e.purpose) { [string]$e.purpose } else { "client" }
  $shaValue = if ($isDynamicSettings) { "" } else { $hash }
  $sizeValue = if ($isDynamicSettings) { 0 } else { $_.Length }
  $entry = [ordered]@{
    relativeDestination = $relPosix
    sha256 = $shaValue
    size = $sizeValue
    version = $Version
    required = [bool]$required
    purpose = $purposeDefault
  }
  if ($isDynamicSettings) {
    $entry["type"] = "dynamic"
    $entry["owner"] = "CrowsRP"
    $entry["required"] = $true
    $entry["purpose"] = "dynamic-client-settings"
  }
  elseif ($isSkse) {
    $entry["required"] = $true
    $entry["purpose"] = "skse"
  }
  elseif ($isAddressLib) {
    $entry["required"] = $true
    $entry["purpose"] = "address-library"
  }
  $portable += $entry
}
$portable = @($portable | Sort-Object { $_.relativeDestination })

$doc = [ordered]@{
  version = $Version
  packageId = "crows-rp-client"
  generatedAtUtc = (Get-Date).ToUniversalTime().ToString("o")
  skympCommit = $SkympCommit
  files = $portable
}
$utf8 = New-Object System.Text.UTF8Encoding $false
[System.IO.File]::WriteAllText((Join-Path $content "manifest.json"), ($doc | ConvertTo-Json -Depth 8), $utf8)

Write-Host ("Manifest gerado: {0} entradas (hashes do disco em content/)" -f $portable.Count)

& (Join-Path $PSScriptRoot "Validate-OfficialClientPackage.ps1") -PackageRoot $content
if ($LASTEXITCODE -ne 0) { throw "ValidateOfficialClientPackage falhou" }

$fileName = "crows-rp-client-$Version.zip"
$zipPath = Join-Path $OutputDir $fileName
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }

Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($content, $zipPath, [System.IO.Compression.CompressionLevel]::Optimal, $false)

$zipHash = (Get-FileHash -Path $zipPath -Algorithm SHA256).Hash.ToUpperInvariant()
$zipSize = (Get-Item $zipPath).Length

$packageJson = [ordered]@{
  packageId = "crows-rp-client"
  version = $Version
  fileName = $fileName
  sha256 = $zipHash
  size = $zipSize
  skympCommit = $SkympCommit
}
[System.IO.File]::WriteAllText((Join-Path $OutputDir "package.json"), ($packageJson | ConvertTo-Json -Depth 4), $utf8)

New-Item -ItemType Directory -Force -Path $FeedDir | Out-Null
Copy-Item $zipPath (Join-Path $FeedDir $fileName) -Force
Copy-Item (Join-Path $OutputDir "package.json") (Join-Path $FeedDir "package.json") -Force
Copy-Item $zipPath (Join-Path $FeedDir "crows-rp-client-latest.zip") -Force

# Atualiza pagina de download (launcher + pacote completo) no feed beta/raiz
$writeIndex = Join-Path $PSScriptRoot "Write-UpdateFeedIndex.ps1"
$feedRoot = Split-Path -Parent $FeedDir
$betaFeed = Join-Path $feedRoot "beta"
$betaSetup = Get-ChildItem $betaFeed -Filter "*-beta-Setup.exe" -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime -Descending |
  Select-Object -First 1
if ($betaSetup) {
  & $writeIndex `
    -OutputPath (Join-Path $betaFeed "index.html") `
    -SetupHref $betaSetup.Name `
    -SetupLabel "Baixar Launcher Beta" `
    -Channel "beta" `
    -Title "Crows RP - Launcher Beta" `
    -ClientPackageJson (Join-Path $FeedDir "package.json") `
    -ClientHrefPrefix "/client"
  & $writeIndex `
    -OutputPath (Join-Path $feedRoot "index.html") `
    -SetupHref ("/beta/" + $betaSetup.Name) `
    -SetupLabel "Baixar Launcher Beta" `
    -Channel "beta" `
    -Title "Crows RP - Launcher Beta" `
    -ClientPackageJson (Join-Path $FeedDir "package.json") `
    -ClientHrefPrefix "/client"
}

Write-Host ("OK zip: {0} ({1} bytes)" -f $zipPath, $zipSize)
Write-Host ("OK feed: {0}" -f $FeedDir)
Write-Host ("SHA256: {0}" -f $zipHash)

if ($AlsoSyncLocalAppData) {
  $dest = Join-Path $env:LOCALAPPDATA "CrowsRP\ClientProfile\official\current"
  if (Test-Path $dest) { Remove-Item $dest -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  robocopy $content $dest /E /NFL /NDL /NJH /NJS /nc /ns /np | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy LocalAppData falhou: $LASTEXITCODE" }
  $metaLocal = [ordered]@{
    packageId = "crows-rp-client"
    version = $Version
    sha256 = $zipHash
    skympCommit = $SkympCommit
    installedAtUtc = (Get-Date).ToUniversalTime().ToString("o")
  }
  [System.IO.File]::WriteAllText((Join-Path $dest "package-meta.json"), ($metaLocal | ConvertTo-Json), $utf8)
  Write-Host "OK LocalAppData official/current sincronizado"
}
