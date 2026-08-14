/**
 * Crows RP — probe in-game (robusto).
 * Gera: Documents\My Games\Skyrim Special Edition\SKSE\crows-client-probe.log
 */
/* eslint-disable */
// @ts-nocheck
(function crowsClientProbe() {
  var PLUGIN = "crows-client-probe";
  var startedAt = Date.now();
  var tickCount = 0;
  var lastHeartbeat = 0;
  var started = false;
  var textId = null;

  function sp() {
    try {
      return typeof skyrimPlatform !== "undefined" ? skyrimPlatform : null;
    } catch (_) {
      return null;
    }
  }

  function log() {
    var parts = [];
    for (var i = 0; i < arguments.length; i++) parts.push(String(arguments[i]));
    var msg = parts.join(" ");
    var p = sp();
    if (!p) return;

    // writeLogs cria Documents/.../SKSE/<nome>.log
    try {
      if (typeof p.writeLogs === "function") {
        p.writeLogs(PLUGIN, msg);
        p.writeLogs("crows-client-probe", msg);
      }
    } catch (_) {}

    try {
      if (typeof p.printConsole === "function") p.printConsole("[crows-probe] " + msg);
    } catch (_) {}

    // Fallback: console (aparece no skyrim-platform.log em alguns builds)
    try {
      if (typeof console !== "undefined" && console.log) console.log("[crows-probe] " + msg);
    } catch (_) {}
  }

  function safe(fn, fallback) {
    try {
      return fn();
    } catch (e) {
      return fallback;
    }
  }

  function showHud(msg) {
    var p = sp();
    if (!p || typeof p.createText !== "function") return;
    try {
      if (textId == null) {
        textId = p.createText(40, 40, msg, [1, 0.85, 0.4, 1], PLUGIN);
        if (typeof p.setTextSize === "function") p.setTextSize(textId, 18);
        if (typeof p.setTextsVisibility === "function") p.setTextsVisibility("on");
      } else if (typeof p.setTextString === "function") {
        p.setTextString(textId, msg);
      }
    } catch (_) {}
  }

  function report(reason) {
    var p = sp();
    var connected = safe(function () {
      return !!(p && p.mpClientPlugin && typeof p.mpClientPlugin.isConnected === "function" &&
        p.mpClientPlugin.isConnected());
    }, false);

    var hasWriteLogs = !!(p && typeof p.writeLogs === "function");
    var hasOn = !!(p && typeof p.on === "function");

    var skympSrc = safe(function () {
      return p && typeof p.getPluginSourceCode === "function"
        ? String(p.getPluginSourceCode("skymp5-client") || "")
        : "";
    }, "");
    var skympLen = skympSrc.length;
    var keepMp = skympSrc.indexOf("SKYRP-KEEP-MP") >= 0;
    var oldSpMsg = skympSrc.indexOf("Save has been loaded in multiplayer") >= 0;

    // Só Plugins/ — nunca PluginsDev (API throws se arquivo ausente)
    var uiLen = safe(function () {
      return p && typeof p.getPluginSourceCode === "function"
        ? String(p.getPluginSourceCode("crows-ui-client") || "").length
        : -1;
    }, -1);

    var menus = safe(function () {
      if (!p || !p.Ui || typeof p.Ui.isMenuOpen !== "function") return "n/a";
      var names = ["Main Menu", "Loading Menu", "Journal Menu"];
      var open = [];
      for (var i = 0; i < names.length; i++) {
        if (p.Ui.isMenuOpen(names[i])) open.push(names[i]);
      }
      return open.length ? open.join(",") : "none";
    }, "err");

    log(
      "probe reason=" + reason +
        " uptimeMs=" + (Date.now() - startedAt) +
        " writeLogs=" + hasWriteLogs +
        " on=" + hasOn +
        " connected=" + connected +
        " skymp5Chars=" + skympLen +
        " keepMp=" + keepMp +
        " oldSpMsg=" + oldSpMsg +
        " uiChars=" + uiLen +
        " menus=" + menus +
        " ticks=" + tickCount
    );

    showHud(
      "CROWS 1.0.86 | KEEP-MP=" + (keepMp ? "YES" : "NO") +
        " | oldMsg=" + (oldSpMsg ? "YES" : "NO") +
        " | conn=" + connected
    );
  }

  function onUpdate() {
    tickCount++;
    if (tickCount === 1 || tickCount === 60) report("update-" + tickCount);
    var now = Date.now();
    if (now - lastHeartbeat > 10000) {
      lastHeartbeat = now;
      report("heartbeat");
    }
  }

  function start() {
    if (started) return true;
    var p = sp();
    if (!p) return false;
    if (typeof p.on !== "function") {
      log("FAIL skyrimPlatform.on missing");
      return false;
    }
    try {
      p.on("update", onUpdate);
      started = true;
      log("boot plugin=" + PLUGIN + " started=true");
      report("load");
      return true;
    } catch (e) {
      log("FAIL start: " + e);
      return false;
    }
  }

  // Tenta já; se Platform ainda não estiver pronto, retenta no próximo tick via setTimeout se existir
  if (!start()) {
    var tries = 0;
    var timer = null;
    function retry() {
      tries++;
      if (start() || tries > 50) {
        if (timer && typeof clearInterval === "function") clearInterval(timer);
        if (!started) {
          // última tentativa: só logar se sp existir
          log("FAIL could not bind update after retries=" + tries);
        }
        return;
      }
    }
    try {
      if (typeof setInterval === "function") timer = setInterval(retry, 200);
      else retry();
    } catch (_) {
      retry();
    }
  }
})();
