/* Crows RP — força OneHanded/Sneak = 100 e concede árvores de perk. Remova após usar. */
(function forceOneHandedAndSneakFull() {
  var TARGET = 100;
  var oneHandedIds = [
    0x000babe4, 0x00079343, 0x00079342, 0x00079344, 0x00079345, 0x00052d50, 0x0003fffa,
    0x000c3678, 0x000c3679, 0x0005f592, 0x000c1e92, 0x000c1e93, 0x0005f56f, 0x000c1e90,
    0x000c1e91, 0x00106256, 0x00106257, 0x00106258, 0x0003af81, 0x000cb406, 0x0003afa6,
  ];
  var sneakIds = [
    0x000be126, 0x000c07c6, 0x000c07c7, 0x000c07c8, 0x000c07c9, 0x00058210, 0x001036f0,
    0x00058211, 0x00058213, 0x0005820c, 0x00105f23, 0x00105f24, 0x00058214,
  ];

  function say(msg) {
    try {
      if (typeof skyrimPlatform !== "undefined" && skyrimPlatform.printConsole) {
        skyrimPlatform.printConsole(msg);
      }
    } catch (_) {}
  }

  if (typeof skyrimPlatform === "undefined") return;

  function setSkill(player, name, value) {
    try {
      if (typeof player.setActorValue === "function") {
        player.setActorValue(name, value);
        return true;
      }
    } catch (_) {}
    try {
      if (typeof player.forceActorValue === "function") {
        player.forceActorValue(name, value);
        return true;
      }
    } catch (_) {}
    try {
      if (typeof skyrimPlatform.callNative === "function") {
        skyrimPlatform.callNative("Actor", "SetActorValue", player, name, value);
        return true;
      }
    } catch (_) {}
    try {
      var cur = typeof player.getActorValue === "function" ? player.getActorValue(name) : 15;
      var delta = value - cur;
      if (typeof player.modActorValue === "function") {
        player.modActorValue(name, delta);
        return true;
      }
    } catch (_) {}
    return false;
  }

  function readSkill(player, name) {
    try {
      if (typeof player.getActorValue === "function") return player.getActorValue(name);
    } catch (_) {}
    return -1;
  }

  function grantTree(ids, label) {
    var Game = skyrimPlatform.Game;
    var Perk = skyrimPlatform.Perk;
    var player = Game.getPlayer();
    if (!player) return { added: 0, skipped: ids.length };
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
    say("[CROWS] " + label + ": added=" + added + " skipped=" + skipped);
    return { added: added, skipped: skipped };
  }

  var attempts = 0;
  var perksDone = false;
  var lastLog = 0;
  skyrimPlatform.on("update", function () {
    attempts += 1;
    if (attempts < 20) return;
    var player = skyrimPlatform.Game.getPlayer();
    if (!player) return;

    // Reaplica skills com frequência (SkyMP tende a resetar AV locais)
    setSkill(player, "OneHanded", TARGET);
    setSkill(player, "Sneak", TARGET);

    if (!perksDone && attempts >= 30) {
      perksDone = true;
      grantTree(oneHandedIds, "One-Handed perk tree");
      grantTree(sneakIds, "Sneak perk tree");
      try {
        if (skyrimPlatform.mpClientPlugin && typeof skyrimPlatform.mpClientPlugin.send === "function") {
          skyrimPlatform.mpClientPlugin.send(
            JSON.stringify({
              customPacketType: "progression:perks:sync",
              perkRanks: { Armsman: 5, Stealth: 5, Backstab: 1, AssassinsBlade: 1 },
            }),
          );
        }
      } catch (_) {}
    }

    if (attempts - lastLog >= 60) {
      lastLog = attempts;
      say(
        "[CROWS] skills now OneHanded=" +
          readSkill(player, "OneHanded") +
          " Sneak=" +
          readSkill(player, "Sneak"),
      );
    }
  });
})();
