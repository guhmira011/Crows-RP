#Requires -Version 5.1
<#
.SYNOPSIS
  Impede o cliente de cair em single-player no join automatico do Crows.

  Sintoma: "Save has been loaded in multiplayer, switching to the single-player mode"
  durante o puxao automatico → NetworkingService.close() → 1 pong → disconnect/crash.

  Causas tratadas:
  1) LoadGameService marcava isCausedBySkyrimPlatform DEPOIS de sp.loadGame (race).
  2) Qualquer gameLoad sem flag matava a sessao MP (launcher so usa multiplayer).

  Idempotente (marcador SKYRP-KEEP-MP).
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

if ($text -match "SKYRP-KEEP-MP") {
  Write-Host "OK: KEEP-MP ja presente em $ClientJs"
  exit 0
}

$nl = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }
$changed = $false

$oldLoad = @'
    LoadGameService.prototype.loadGame = function (pos, rot, worldOrCell, changeFormNpc, loadOrder, time) {
        try {
            // @ts-ignore
            this.sp.loadGame(pos, rot, worldOrCell, changeFormNpc, loadOrder, time);
        }
        catch (e) {
            // Hotfix non-vanilla headparts bug
            // @ts-ignore
            this.sp.loadGame(pos, rot, worldOrCell, undefined, loadOrder, time);
        }
        this._isCausedBySkyrimPlatform = true;
    };
'@

$newLoad = @'
    LoadGameService.prototype.loadGame = function (pos, rot, worldOrCell, changeFormNpc, loadOrder, time) {
        /* SKYRP-KEEP-MP: marcar ANTES — sp.loadGame pode completar/emitir cedo demais */
        this._isCausedBySkyrimPlatform = true;
        try {
            // @ts-ignore
            this.sp.loadGame(pos, rot, worldOrCell, changeFormNpc, loadOrder, time);
        }
        catch (e) {
            // Hotfix non-vanilla headparts bug
            // @ts-ignore
            this.sp.loadGame(pos, rot, worldOrCell, undefined, loadOrder, time);
        }
    };
'@

$oldLoad = ($oldLoad -replace "`r`n", "`n" -replace "`n", $nl).TrimEnd()
$newLoad = ($newLoad -replace "`r`n", "`n" -replace "`n", $nl).TrimEnd()

if ($text.Contains($oldLoad)) {
  $text = $text.Replace($oldLoad, $newLoad)
  $changed = $true
  Write-Host "Aplicado: LoadGameService flag-before-call"
}
else {
  Write-Warning "Needle LoadGameService.loadGame nao encontrado"
}

$oldSp = @'
    SinglePlayerService.prototype.onGameLoad = function (event) {
        if (!event.isCausedBySkyrimPlatform && !this._isSinglePlayer) {
            this.sp.Debug.messageBox('Save has been loaded in multiplayer, switching to the single-player mode');
            this.controller.lookupListener(_networkingService__WEBPACK_IMPORTED_MODULE_1__.NetworkingService).close();
            this._isSinglePlayer = true;
            this.sp.Game.setInChargen(false, false, false);
        }
    };
'@

$newSp = @'
    SinglePlayerService.prototype.onGameLoad = function (event) {
        if (!event.isCausedBySkyrimPlatform && !this._isSinglePlayer) {
            /* SKYRP-KEEP-MP: launcher Crows e so-MP — nao matar sessao no join/race menu */
            try {
                (0,skyrimPlatform__WEBPACK_IMPORTED_MODULE_0__.printConsole)(
                    "SKYRP KEEP-MP: gameLoad sem flag SP (ignorado; mantendo multiplayer)"
                );
            } catch (__eKeepMp) { }
            return;
        }
    };
'@

$oldSp = ($oldSp -replace "`r`n", "`n" -replace "`n", $nl).TrimEnd()
$newSp = ($newSp -replace "`r`n", "`n" -replace "`n", $nl).TrimEnd()

# SinglePlayerService module may not import skyrimPlatform as that name — check imports
# In webpack bundle, SinglePlayerService only imports clientListener + networkingService.
# printConsole must use this.sp.printConsole if available, or Debug.notification.

$newSpSafe = @'
    SinglePlayerService.prototype.onGameLoad = function (event) {
        if (!event.isCausedBySkyrimPlatform && !this._isSinglePlayer) {
            /* SKYRP-KEEP-MP: launcher Crows e so-MP — nao matar sessao no join/race menu */
            try {
                if (this.sp && typeof this.sp.printConsole === "function") {
                    this.sp.printConsole("SKYRP KEEP-MP: gameLoad sem flag SP (ignorado; mantendo multiplayer)");
                }
            } catch (__eKeepMp) { }
            return;
        }
    };
'@
$newSpSafe = ($newSpSafe -replace "`r`n", "`n" -replace "`n", $nl).TrimEnd()

if ($text.Contains($oldSp)) {
  $text = $text.Replace($oldSp, $newSpSafe)
  $changed = $true
  Write-Host "Aplicado: SinglePlayerService keep-MP (sem close/messageBox)"
}
else {
  Write-Warning "Needle SinglePlayerService.onGameLoad nao encontrado"
}

if (-not $changed) {
  throw "Nenhum patch KEEP-MP aplicado — abortando"
}

if ($text -notmatch "SKYRP-KEEP-MP") {
  throw "Marcador SKYRP-KEEP-MP ausente apos patch"
}

[IO.File]::WriteAllText($ClientJs, $text, $utf8)
Write-Host "OK: KEEP-MP escrito em $ClientJs"
