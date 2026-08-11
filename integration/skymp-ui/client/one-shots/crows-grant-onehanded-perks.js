/* Crows RP — concede a árvore completa de One-Handed (vanilla). Remova após usar. */
(function grantOneHandedPerkTree() {
  var ids = [
    0x000babe4, // Armsman 1
    0x00079343, // Armsman 2
    0x00079342, // Armsman 3
    0x00079344, // Armsman 4
    0x00079345, // Armsman 5
    0x00052d50, // Fighting Stance
    0x0003fffa, // Hack and Slash 1
    0x000c3678, // Hack and Slash 2
    0x000c3679, // Hack and Slash 3
    0x0005f592, // Bone Breaker 1
    0x000c1e92, // Bone Breaker 2
    0x000c1e93, // Bone Breaker 3
    0x0005f56f, // Bladesman 1
    0x000c1e90, // Bladesman 2
    0x000c1e91, // Bladesman 3
    0x00106256, // Dual Flurry 1
    0x00106257, // Dual Flurry 2
    0x00106258, // Dual Savagery
    0x0003af81, // Savage Strike
    0x000cb406, // Critical Charge
    0x0003afa6, // Paralyzing Strike
  ];

  function say(msg) {
    try {
      if (typeof skyrimPlatform !== "undefined" && skyrimPlatform.printConsole) {
        skyrimPlatform.printConsole(msg);
      }
    } catch (_) {}
  }

  if (typeof skyrimPlatform === "undefined") {
    return;
  }

  var attempts = 0;
  var done = false;
  skyrimPlatform.on("update", function () {
    if (done) return;
    attempts += 1;
    if (attempts < 30) return; // espera player pronto
    done = true;
    try {
      var Game = skyrimPlatform.Game;
      var Perk = skyrimPlatform.Perk;
      var player = Game.getPlayer();
      if (!player) {
        say("[CROWS] One-Handed perks: sem player");
        return;
      }
      var added = 0;
      var skipped = 0;
      for (var i = 0; i < ids.length; i++) {
        var form = Game.getFormEx(ids[i]);
        var perk = form ? Perk.from(form) : null;
        if (!perk) {
          skipped += 1;
          continue;
        }
        try {
          if (player.hasPerk(perk)) {
            skipped += 1;
            continue;
          }
          player.addPerk(perk);
          added += 1;
        } catch (e) {
          skipped += 1;
        }
      }
      say("[CROWS] One-Handed perk tree: added=" + added + " skipped=" + skipped);
      try {
        if (skyrimPlatform.mpClientPlugin && typeof skyrimPlatform.mpClientPlugin.send === "function") {
          skyrimPlatform.mpClientPlugin.send(
            JSON.stringify({
              customPacketType: "progression:perks:sync",
              perkRanks: { Armsman: 5 },
            }),
            true,
          );
          say("[CROWS] perkRanks Armsman=5 enviado ao servidor");
        }
      } catch (e2) {
        say("[CROWS] perk sync fail: " + (e2 && e2.message ? e2.message : String(e2)));
      }
    } catch (e) {
      say("[CROWS] One-Handed perks FAIL: " + (e && e.message ? e.message : String(e)));
    }
  });
})();
