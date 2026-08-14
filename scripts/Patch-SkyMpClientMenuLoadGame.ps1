#Requires -Version 5.1
<#
.SYNOPSIS
  Corrige trava no menu principal: moveRefr nao pode roubar spawnTask antes do loadGame,
  e loadOrder vazio usa masters vanilla.

  Sintoma: ticket consumed + Logged as + character-ready, mas sem HUD/pong (preso no menu).
  Jonathan "single player" = clicou Novo Jogo no menu vanilla com sessao SkyMP aberta.

  Idempotente (marcador SKYRP-MENU-LOADGAME).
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

if ($text -match "SKYRP-MENU-LOADGAME") {
  Write-Host "OK: MENU-LOADGAME ja presente em $ClientJs"
  exit 0
}

$nl = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }
$changed = $false

$oldHead = @'
        if (msg.isMe) {
            var spawnTask_1 = { running: false };
            (0,skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.once)('update', function () {
                // Use MoveRefrToPosition to spawn if possible (not in main menu)
                // In case of connection lost this is essential
                if (!spawnTask_1.running) {
                    spawnTask_1.running = true;
                    (0,_logging__WEBPACK_IMPORTED_MODULE_17__.logTrace)(_this, 'Using moveRefrToPosition to spawn player');
'@
$newHead = @'
        if (msg.isMe) {
            var spawnTask_1 = { running: false, loadGameDone: false };
            var __skyrpIsMainMenuOpen = function () {
                /* SKYRP-MENU-LOADGAME */
                try { return skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.Ui.isMenuOpen("Main Menu"); } catch (__eMm) { return false; }
            };
            (0,skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.once)('update', function () {
                // Use MoveRefrToPosition to spawn if possible (not in main menu)
                // In case of connection lost this is essential
                // SKYRP: do not steal spawnTask on Main Menu — blocks tick→loadGame
                if (!spawnTask_1.running && !__skyrpIsMainMenuOpen()) {
                    spawnTask_1.running = true;
                    (0,_logging__WEBPACK_IMPORTED_MODULE_17__.logTrace)(_this, 'Using moveRefrToPosition to spawn player');
'@

$oldHead = ($oldHead -replace "`r`n", "`n" -replace "`n", $nl).TrimEnd()
$newHead = ($newHead -replace "`r`n", "`n" -replace "`n", $nl).TrimEnd()

if ($text.Contains($oldHead)) {
  $text = $text.Replace($oldHead, $newHead)
  $changed = $true
  Write-Host "Aplicado: spawnTask Main Menu guard"
}
else {
  Write-Warning "Needle spawnTask head nao encontrado"
}

# Tick path: prefer loadGame + vanilla fallback (works with or without prior SAFE-MODCOUNT)
$oldTickSafe = @'
            (0,skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.once)('tick', function () {
                (0,skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.once)('tick', function () {
                    if (!spawnTask_1.running) {
                        spawnTask_1.running = true;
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

$oldTickStock = @'
            (0,skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.once)('tick', function () {
                (0,skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.once)('tick', function () {
                    if (!spawnTask_1.running) {
                        spawnTask_1.running = true;
                        var loadOrder = new Array();
                        for (var i_2 = 0; i_2 < _this.sp.Game.getModCount(); ++i_2) {
                            loadOrder.push(_this.sp.Game.getModName(i_2));
                        }
'@

$newTick = @'
            (0,skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.once)('tick', function () {
                (0,skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.once)('tick', function () {
                    var __skyrpMustLoadGame = !spawnTask_1.loadGameDone && (!spawnTask_1.running || __skyrpIsMainMenuOpen());
                    if (__skyrpMustLoadGame) {
                        spawnTask_1.running = true;
                        spawnTask_1.loadGameDone = true;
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
                        }
                        catch (__skyrpModErr) {
                            loadOrder = [];
                        }
                        if (loadOrder.length === 0) {
                            loadOrder = ["Skyrim.esm", "Update.esm", "Dawnguard.esm", "HearthFires.esm", "Dragonborn.esm"];
                            try { (0,skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.printConsole)("SKYRP loadGame using vanilla loadOrder fallback"); } catch (__e1) { }
                        }
'@

$oldTickSafe = ($oldTickSafe -replace "`r`n", "`n" -replace "`n", $nl).TrimEnd()
$oldTickStock = ($oldTickStock -replace "`r`n", "`n" -replace "`n", $nl).TrimEnd()
$newTick = ($newTick -replace "`r`n", "`n" -replace "`n", $nl).TrimEnd()

if ($text.Contains($oldTickSafe)) {
  $text = $text.Replace($oldTickSafe, $newTick)
  $changed = $true
  Write-Host "Aplicado: tick loadGame prefer + vanilla fallback (SAFE)"
}
elseif ($text.Contains($oldTickStock)) {
  $text = $text.Replace($oldTickStock, $newTick)
  $changed = $true
  Write-Host "Aplicado: tick loadGame prefer + vanilla fallback (stock)"
}
else {
  Write-Warning "Needle tick loadGame nao encontrado"
}

if (-not $changed) {
  throw "Nenhum patch MENU-LOADGAME aplicado — abortando"
}
if ($text -notmatch "SKYRP-MENU-LOADGAME") {
  throw "Marcador SKYRP-MENU-LOADGAME ausente apos patch"
}

[IO.File]::WriteAllText($ClientJs, $text, $utf8)
Write-Host "Salvo: $ClientJs"
