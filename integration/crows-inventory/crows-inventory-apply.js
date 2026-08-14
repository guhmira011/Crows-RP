/**
 * Crows RP — aplica inventário autoritativo no PC local via SkyMP setInventory.
 *
 * O gamemode envia customPacket "inventory:apply" depois de mp.set(actor, "inventory").
 * Aqui atualizamos storage.pcInv (fonte do loop nativo do skymp5-client) e
 * chamamos setInventory no Form 0x14 para refletir na UI nativa imediatamente.
 *
 * applySeq monotônico: ignora packets stale (causa de flicker 4 itens → 1).
 */
/* eslint-disable */
// @ts-nocheck
(function crowsInventoryApply() {
  var PREFIX = "[CROWS_INV_APPLY]";
  var lastApplySeq = 0;
  var lastPacketKey = "";

  function sp() {
    try {
      return typeof skyrimPlatform !== "undefined" ? skyrimPlatform : null;
    } catch (_) {
      return null;
    }
  }

  function log(msg) {
    var p = sp();
    try {
      if (p && typeof p.printConsole === "function") p.printConsole(PREFIX + " " + msg);
    } catch (_) {}
    try {
      if (p && typeof p.writeLogs === "function") p.writeLogs("crows-inventory-apply", msg);
    } catch (_) {}
  }

  function cleanEntries(raw) {
    var list = Array.isArray(raw) ? raw : [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var e = list[i] || {};
      var baseId = Number(e.baseId);
      var count = Number(e.count);
      if (!(baseId > 0) || !(count > 0)) continue;
      var row = { baseId: baseId, count: count };
      if (e.worn) row.worn = true;
      if (e.wornLeft) row.wornLeft = true;
      if (typeof e.health === "number" && e.health > 0 && e.health !== 1) row.health = e.health;
      if (typeof e.enchantmentId === "number" && e.enchantmentId > 0) row.enchantmentId = e.enchantmentId;
      if (typeof e.name === "string" && e.name) row.name = e.name;
      out.push(row);
    }
    // Colapsa stacks idênticos antes de setInventory.
    var merged = {};
    var keys = [];
    for (var j = 0; j < out.length; j++) {
      var r = out[j];
      var k =
        r.baseId +
        "|" +
        (r.worn ? 1 : 0) +
        "|" +
        (r.wornLeft ? 1 : 0) +
        "|" +
        (r.health || 0) +
        "|" +
        (r.enchantmentId || 0) +
        "|" +
        (r.name || "");
      if (merged[k]) merged[k].count += r.count;
      else {
        merged[k] = {
          baseId: r.baseId,
          count: r.count,
        };
        if (r.worn) merged[k].worn = true;
        if (r.wornLeft) merged[k].wornLeft = true;
        if (r.health) merged[k].health = r.health;
        if (r.enchantmentId) merged[k].enchantmentId = r.enchantmentId;
        if (r.name) merged[k].name = r.name;
        keys.push(k);
      }
    }
    var flat = [];
    for (var n = 0; n < keys.length; n++) flat.push(merged[keys[n]]);
    return flat;
  }

  function applyInventoryPayload(payload) {
    var p = sp();
    if (!p) return false;

    var seq = Number(payload && payload.applySeq ? payload.applySeq : 0);
    var at = Number(payload && payload.at ? payload.at : 0);
    var packetKey = seq + ":" + at + ":" + (payload && payload.profileId ? payload.profileId : "");
    // Dual listener (relay + on customPacket) — aplica uma vez por packet.
    if (packetKey && packetKey === lastPacketKey) return false;
    if (seq > 0 && seq < lastApplySeq) {
      log("ignore stale applySeq=" + seq + " last=" + lastApplySeq);
      return false;
    }
    if (seq > lastApplySeq) lastApplySeq = seq;
    lastPacketKey = packetKey;

    var entries = cleanEntries(
      (payload && payload.inventory && payload.inventory.entries) ||
        (payload && payload.entries) ||
        []
    );
    var inv = { entries: entries };

    // Mantém o estado que o skymp5-client reaplica a cada ~5s.
    try {
      if (p.storage) p.storage["pcInv"] = inv;
    } catch (_) {}

    var player = null;
    try {
      player = p.Game && p.Game.getPlayer ? p.Game.getPlayer() : null;
    } catch (_) {}
    if (!player) {
      log("player null — só storage.pcInv atualizado, stacks=" + entries.length);
      return false;
    }

    var formId = 0x14;
    try {
      formId = player.getFormID();
    } catch (_) {}

    try {
      if (typeof p.setInventory === "function") {
        p.setInventory(formId, inv);
        log(
          "setInventory ok form=0x" +
            Number(formId).toString(16) +
            " seq=" +
            seq +
            " stacks=" +
            entries.length
        );
        return true;
      }
      log("setInventory API ausente");
      return false;
    } catch (e) {
      log("setInventory erro: " + (e && e.message ? e.message : e));
      return false;
    }
  }

  function onPacket(raw) {
    try {
      var content = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (!content || content.customPacketType !== "inventory:apply") return;
      applyInventoryPayload(content);
    } catch (e) {
      log("packet erro: " + (e && e.message ? e.message : e));
    }
  }

  var p = sp();
  if (!p) {
    // Platform ainda carregando
    try {
      if (typeof setTimeout === "function") {
        setTimeout(function () {
          try {
            crowsInventoryApply();
          } catch (_) {}
        }, 1000);
      }
    } catch (_) {}
    return;
  }

  // Relay do skymp5-client (patch SKYRP-HUD-RELAY) + fallback on(customPacket)
  try {
    globalThis.__crowsOnCustomPacketInventory = onPacket;
    var prev = globalThis.__crowsOnCustomPacket;
    globalThis.__crowsOnCustomPacket = function (raw) {
      try {
        if (typeof prev === "function") prev(raw);
      } catch (_) {}
      onPacket(raw);
    };
  } catch (_) {}

  try {
    if (typeof p.on === "function") {
      p.on("customPacket", function (raw) {
        onPacket(raw);
      });
    }
  } catch (_) {}

  log("listener inventory:apply pronto");
})();
