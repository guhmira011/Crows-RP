#Requires -Version 5.1
<#
.SYNOPSIS
  Aplica patches SKYRP no skymp5-client.js (staging), sem tocar upstream:
    1) SKYRP-BYPASS — GameTicket silencioso (sem UI AUTHORIZATION)
    2) SKYRP-BYPASS browser load — não mostra widgets se ticket existe
    3) force CEF visible — após falha de silent-auth, mostra erro em vez do menu vanilla

  Idempotente (marcadores SKYRP-BYPASS / force CEF visible).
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
  throw "Arquivo não encontrado: $ClientJs"
}

$utf8 = New-Object System.Text.UTF8Encoding $false
$text = [IO.File]::ReadAllText($ClientJs)

function Replace-Once([string]$haystack, [string]$old, [string]$new, [string]$label) {
  $idx = $haystack.IndexOf($old)
  if ($idx -lt 0) { throw "Needle nao encontrado para $label" }
  if ($haystack.IndexOf($old, $idx + 1) -ge 0) {
    throw "Needle ambiguo (mais de uma ocorrencia) para $label"
  }
  return $haystack.Remove($idx, $old.Length).Insert($idx, $new)
}

$changed = $false

# --- 1) onAuthNeeded silent ticket ---
if ($text -notmatch "SKYRP-BYPASS: launcher GameTicket") {
  $old1 = @'
        else {
            (0,_logging__WEBPACK_IMPORTED_MODULE_7__.logTrace)(this, "No offline mode detectted in settings, regular auth needed");
            this.setListenBrowserMessage(true, 'authNeeded event received');
            this.trigger.authNeededFired = true;
            if (this.trigger.conditionMet) {
                this.onBrowserWindowLoadedAndOnlineAuthNeeded();
            }
        }
'@
  $new1 = @'
        else {
            // SKYRP-BYPASS: launcher GameTicket → silent online auth (no AUTHORIZATION UI)
            authData = this.readAuthDataFromDisk();
            if (authData && typeof authData.session === "string" && authData.session.length > 0) {
                (0,_logging__WEBPACK_IMPORTED_MODULE_7__.logTrace)(this, "SKYRP ticket detected, silent authAttempt (no AUTHORIZATION UI)");
                this.setListenBrowserMessage(false, 'skyrp silent auth');
                this.authDialogOpen = false;
                this.authAttemptProgressIndicator = false;
                try {
                    this.sp.browser.executeJavaScript('window.skyrimPlatform.widgets.set([]);');
                    this.sp.browser.setVisible(false);
                    this.sp.browser.setFocused(false);
                }
                catch (_skyrpErr) { }
                this.controller.emitter.emit("authAttempt", { authGameData: { remote: authData } });
                return;
            }
            (0,_logging__WEBPACK_IMPORTED_MODULE_7__.logTrace)(this, "No offline mode detectted in settings, regular auth needed");
            this.setListenBrowserMessage(true, 'authNeeded event received');
            this.trigger.authNeededFired = true;
            if (this.trigger.conditionMet) {
                this.onBrowserWindowLoadedAndOnlineAuthNeeded();
            }
        }
'@
  # Normalize line endings in needles to match file
  $nl = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }
  $old1 = $old1 -replace "`r`n", "`n" -replace "`n", $nl
  $new1 = $new1 -replace "`r`n", "`n" -replace "`n", $nl
  $text = Replace-Once $text $old1 $new1 "onAuthNeeded-bypass"
  $changed = $true
  Write-Host "Aplicado: onAuthNeeded SKYRP-BYPASS"
} else {
  Write-Host "OK: onAuthNeeded bypass ja presente"
}

# --- 2) browser loaded: skip AUTHORIZATION widgets if ticket ---
if ($text -notmatch "SKYRP-BYPASS: never show AUTHORIZATION") {
  $old2 = @'
        (0,_logging__WEBPACK_IMPORTED_MODULE_7__.logTrace)(this, "Showing widgets and starting loop");
        authData = this.readAuthDataFromDisk();
        this.refreshWidgets();
        this.sp.browser.setVisible(true);
        this.sp.browser.setFocused(true);
'@
  $new2 = @'
        authData = this.readAuthDataFromDisk();
        // SKYRP-BYPASS: never show AUTHORIZATION when launcher ticket exists
        if (authData && typeof authData.session === "string" && authData.session.length > 0) {
            (0,_logging__WEBPACK_IMPORTED_MODULE_7__.logTrace)(this, "SKYRP ticket on browser load, silent auth (no widgets)");
            this.setListenBrowserMessage(false, 'skyrp silent auth browser');
            this.authDialogOpen = false;
            this.authAttemptProgressIndicator = false;
            try {
                this.sp.browser.executeJavaScript('window.skyrimPlatform.widgets.set([]);');
                this.sp.browser.setVisible(false);
                this.sp.browser.setFocused(false);
            }
            catch (_skyrpErr2) { }
            this.controller.emitter.emit("authAttempt", { authGameData: { remote: authData } });
            return;
        }
        (0,_logging__WEBPACK_IMPORTED_MODULE_7__.logTrace)(this, "Showing widgets and starting loop");
        this.refreshWidgets();
        this.sp.browser.setVisible(true);
        this.sp.browser.setFocused(true);
'@
  $nl = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }
  $old2 = $old2 -replace "`r`n", "`n" -replace "`n", $nl
  $new2 = $new2 -replace "`r`n", "`n" -replace "`n", $nl
  $text = Replace-Once $text $old2 $new2 "browser-load-bypass"
  $changed = $true
  Write-Host "Aplicado: browser-load SKYRP-BYPASS"
} else {
  Write-Host "OK: browser-load bypass ja presente"
}

# --- 3) loginFailed CEF visible ---
if ($text -notmatch "force CEF visible after silent-auth failure") {
  $old3 = @'
                browserState.loginFailedReason = strings.technicalIssues;
                this.sp.browser.executeJavaScript(new _lib_functionInfo__WEBPACK_IMPORTED_MODULE_3__.FunctionInfo(this.loginFailedWidgetSetter).getText({ events: events, browserState: browserState, authData: authData, strings: strings }));
                authData = null;
                this.writeAuthDataToDisk(null);
'@
  $new3 = @'
                browserState.loginFailedReason = strings.technicalIssues;
                this.sp.browser.executeJavaScript(new _lib_functionInfo__WEBPACK_IMPORTED_MODULE_3__.FunctionInfo(this.loginFailedWidgetSetter).getText({ events: events, browserState: browserState, authData: authData, strings: strings }));
                // SKYRP-BYPASS: force CEF visible after silent-auth failure (otherwise vanilla main menu)
                try { this.sp.browser.setVisible(true); this.sp.browser.setFocused(true); } catch (_e) {}
                authData = null;
                this.writeAuthDataToDisk(null);
'@
  $nl = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }
  $old3 = $old3 -replace "`r`n", "`n" -replace "`n", $nl
  $new3 = $new3 -replace "`r`n", "`n" -replace "`n", $nl
  $text = Replace-Once $text $old3 $new3 "loginFailed-visible"
  $changed = $true
  Write-Host "Aplicado: loginFailed CEF visible"
} else {
  Write-Host "OK: loginFailed CEF visible ja presente"
}

if ($changed) {
  [IO.File]::WriteAllText($ClientJs, $text, $utf8)
  Write-Host "Salvo: $ClientJs"
} else {
  Write-Host "Nenhuma alteracao necessaria."
}
exit 0
