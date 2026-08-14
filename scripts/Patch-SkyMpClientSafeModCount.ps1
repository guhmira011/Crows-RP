#Requires -Version 5.1
<#
.SYNOPSIS
  Torna Game.getModCount seguro no skymp5-client.js.

  Sem a API nativa (Platform desalinhado), o client conecta no server (ticket
  consumed) mas trava no menu porque loadGame nunca roda — falta HUD/pong.

  Idempotente (marcador SKYRP-SAFE-MODCOUNT).
#>
param(
  [string]$ClientJs = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
if (-not $ClientJs) {
  $ClientJs = Join-Path $RepoRoot "runtime\client-staging\Data\Platform\Plugins\skymp5-client.js"
}

if (-not (Test-Path $ClientJs)) {
  throw "Arquivo nao encontrado: $ClientJs"
}

$utf8 = New-Object System.Text.UTF8Encoding $false
$text = [IO.File]::ReadAllText($ClientJs)

if ($text -match "SKYRP-SAFE-MODCOUNT") {
  Write-Host "OK: SAFE-MODCOUNT ja presente em $ClientJs"
  exit 0
}

$changed = $false

# 1) createActor / loadGame — loop critico que trava no menu
$oldLoop = @'
                        var loadOrder = new Array();
                        for (var i_2 = 0; i_2 < _this.sp.Game.getModCount(); ++i_2) {
                            loadOrder.push(_this.sp.Game.getModName(i_2));
                        }
'@
$newLoop = @'
                        var loadOrder = new Array();
                        /* SKYRP-SAFE-MODCOUNT: nunca bloquear loadGame se getModCount ausente */
                        try {
                            var __skyrpGetModCount = _this.sp && _this.sp.Game && _this.sp.Game.getModCount;
                            var __skyrpGetModName = _this.sp && _this.sp.Game && _this.sp.Game.getModName;
                            if (typeof __skyrpGetModCount === "function" && typeof __skyrpGetModName === "function") {
                                for (var i_2 = 0; i_2 < __skyrpGetModCount.call(_this.sp.Game); ++i_2) {
                                    loadOrder.push(__skyrpGetModName.call(_this.sp.Game, i_2));
                                }
                            }
                            else {
                                try { (0,skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.printConsole)("SKYRP getModCount unavailable — loadGame with empty loadOrder"); } catch (__e1) { }
                            }
                        }
                        catch (__skyrpModErr) {
                            try { (0,skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.printConsole)("SKYRP getModCount failed"); } catch (__e2) { }
                        }
'@

# Normalize newlines to file style
$nl = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }
$oldLoop = ($oldLoop -replace "`r`n", "`n" -replace "`n", $nl).TrimEnd()
$newLoop = ($newLoop -replace "`r`n", "`n" -replace "`n", $nl).TrimEnd()

if ($text.Contains($oldLoop)) {
  $text = $text.Replace($oldLoop, $newLoop)
  $changed = $true
  Write-Host "Aplicado: loadGame SAFE-MODCOUNT"
}
else {
  # Try LF-only compact form (single-line minify variants already handled by exact match above)
  Write-Warning "Needle do loop loadGame nao encontrado — verifique skymp5-client.js"
}

# 2) SweetTaffy / hasSweetPie — evita throw no construtor
$oldModCount = "var modCount = this.sp.Game.getModCount();"
$newModCount = @"
var modCount = 0; /* SKYRP-SAFE-MODCOUNT */ try { if (this.sp && this.sp.Game && typeof this.sp.Game.getModCount === "function") { modCount = this.sp.Game.getModCount(); } } catch (__skyrpMc) { modCount = 0; }
"@.Trim()

$count = 0
$searchFrom = 0
while (($idx = $text.IndexOf($oldModCount, $searchFrom)) -ge 0) {
  $text = $text.Remove($idx, $oldModCount.Length).Insert($idx, $newModCount)
  $count++
  $searchFrom = $idx + $newModCount.Length
  $changed = $true
}
if ($count -gt 0) {
  Write-Host "Aplicado: ${count}x this.sp.Game.getModCount() SAFE"
}

# 3) LoadOrderVerification — passa wrappers seguros
$oldEnum = "return this.enumerateClientMods(skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.Game.getModCount, skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.Game.getModName);"
$newEnum = @"
return this.enumerateClientMods(function () { /* SKYRP-SAFE-MODCOUNT */ try { var g = skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.Game; return (g && typeof g.getModCount === "function") ? g.getModCount() : 0; } catch (_e) { return 0; } }, function (idx) { try { var g = skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.Game; return (g && typeof g.getModName === "function") ? g.getModName(idx) : ""; } catch (_e2) { return ""; } });
"@.Trim()

if ($text.Contains($oldEnum)) {
  $text = $text.Replace($oldEnum, $newEnum)
  $changed = $true
  Write-Host "Aplicado: LoadOrderVerification SAFE-MODCOUNT"
}
else {
  Write-Warning "Needle LoadOrderVerification nao encontrado"
}

if (-not $changed) {
  throw "Nenhum patch SAFE-MODCOUNT aplicado — abortando"
}

[IO.File]::WriteAllText($ClientJs, $text, $utf8)
Write-Host "Salvo: $ClientJs"
