/**
 * One-shot: dump online actors + force inventory set for profileId=1 without empty wipe.
 * Run inside skymp container: node /work/_diag_orpeus_inv.js
 * (requires being required from gamemode - better inject via admin file)
 */
"use strict";

// This file is loaded by a tiny poller appended to gamemode if present.
// Prefer: extend attach-inventory with a diag endpoint.

module.exports = function diag(mp) {
  const online = mp.get(0, "onlinePlayers") || [];
  console.log(`[DIAG_INV] onlinePlayers=${online.length}`);
  for (const actorId of online) {
    let pid = null;
    let invCount = 0;
    try {
      pid = mp.get(actorId, "profileId");
      const inv = mp.get(actorId, "inventory") || { entries: [] };
      invCount = Array.isArray(inv.entries) ? inv.entries.length : 0;
    } catch (e) {
      console.log(`[DIAG_INV] actor=0x${Number(actorId).toString(16)} err=${e && e.message}`);
      continue;
    }
    console.log(`[DIAG_INV] actor=0x${Number(actorId).toString(16)} profileId=${pid} invEntries=${invCount}`);
  }
  if (typeof mp.getActorsByProfileId === "function") {
    const actors = mp.getActorsByProfileId(1) || [];
    console.log(`[DIAG_INV] getActorsByProfileId(1)=${actors.map((a) => "0x" + Number(a).toString(16)).join(",")}`);
  }
};
