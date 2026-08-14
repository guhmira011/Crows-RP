/**
 * Crows Party FF — bloqueia OnHit entre membros da mesma party no cliente.
 * O HitService do skymp5-client compara actorId com Set.has estrito; este
 * plugin intercepta o send e descarta o golpe se alvo/agressor estiver no grupo.
 */
(function crowsPartyFf() {
  var PLUGIN = "crows-party-ff";
  var partyIds = new Set();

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
      if (p && typeof p.writeLogs === "function") p.writeLogs(PLUGIN, msg);
    } catch (_) {}
    try {
      if (p && p.printConsole) p.printConsole("[CROWS_PARTY_FF] " + msg);
    } catch (_) {}
  }

  function uniqueForms(set) {
    var seen = {};
    var n = 0;
    set.forEach(function (id) {
      var u = Number(id);
      if (!Number.isFinite(u) || u === 0) return;
      u = u < 0 ? u >>> 0 : u;
      if (u >= 0x100000000) u -= 0x100000000;
      u = u >>> 0;
      if (!u || seen[u]) return;
      seen[u] = 1;
      n++;
    });
    return n;
  }

  function applyPartyUpdate(raw) {
    var members = Array.isArray(raw.members) ? raw.members : [];
    var next = new Set();
    for (var i = 0; i < members.length; i++) {
      var m = members[i];
      var n = Number(m && m.actorId);
      if (!Number.isFinite(n) || n === 0) continue;
      var u = n < 0 ? n >>> 0 : n;
      if (u >= 0x100000000) u -= 0x100000000;
      u = u >>> 0;
      if (!u) continue;
      next.add(u);
      next.add(u | 0);
      next.add(u + 0x100000000);
    }
    if (members.length === 0) {
      partyIds = new Set();
    } else if (uniqueForms(next) < 2 && uniqueForms(partyIds) >= 2) {
      partyIds.forEach(function (id) { next.add(id); });
      partyIds = next;
      log("roster merge (servidor incompleto) n=" + partyIds.size);
    } else {
      partyIds = next;
    }
    try {
      var p = sp();
      if (p) {
        p.storage = p.storage || {};
        p.storage.crowsPartyActorIds = Array.from(partyIds);
      }
    } catch (_) {}
    log("roster=" + Array.from(partyIds).join(",") + " n=" + partyIds.size);
  }

  function inParty(id) {
    var n = Number(id);
    if (!Number.isFinite(n) || n === 0) return false;
    if (partyIds.has(n)) return true;
    var u = n < 0 ? n >>> 0 : n;
    if (u >= 0x100000000) u -= 0x100000000;
    u = u >>> 0;
    return partyIds.has(u) || partyIds.has(u | 0) || partyIds.has(u + 0x100000000);
  }

  function onPacket(raw) {
    try {
      var content = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (!content || content.customPacketType !== "PartyUpdate") return;
      applyPartyUpdate(content);
    } catch (_) {}
  }

  function wrapSend() {
    var p = sp();
    if (!p || !p.mpClientPlugin || typeof p.mpClientPlugin.send !== "function") return false;
    if (p.mpClientPlugin.__crowsPartyFfWrapped) return true;
    var orig = p.mpClientPlugin.send.bind(p.mpClientPlugin);
    p.mpClientPlugin.send = function (json, reliable) {
      try {
        if (partyIds.size > 0 && typeof json === "string" && /"t"\s*:\s*17\b/.test(json)) {
          var msg = JSON.parse(json);
          if (msg && msg.t === 17 && msg.data) {
            if (inParty(msg.data.target) || inParty(msg.data.aggressor)) {
              log("drop OnHit target=" + msg.data.target + " aggressor=" + msg.data.aggressor);
              return;
            }
          }
        }
      } catch (_) {}
      return orig(json, reliable);
    };
    p.mpClientPlugin.__crowsPartyFfWrapped = true;
    log("send wrapper ativo");
    return true;
  }

  try {
    var prev = globalThis.__crowsOnCustomPacket;
    globalThis.__crowsOnCustomPacket = function (raw) {
      try {
        if (typeof prev === "function") prev(raw);
      } catch (_) {}
      onPacket(raw);
    };
  } catch (_) {}

  var p = sp();
  if (p && typeof p.on === "function") {
    try {
      p.on("customPacket", function (raw) {
        onPacket(raw);
      });
    } catch (_) {}
    try {
      p.on("update", function () {
        if (!p.mpClientPlugin || !p.mpClientPlugin.__crowsPartyFfWrapped) wrapSend();
      });
    } catch (_) {}
  }

  wrapSend();
  log("plugin carregado");
})();
