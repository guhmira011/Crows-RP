/**
 * Generate SkyrimPlatform plugin that disables vanilla ACHR ghosts in
 * wilderness/dungeon catalog cells (not city shops/inns).
 *
 * Usage: node scripts/generate-dungeon-cleaner-client.js
 */
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const catalogPath = path.join(root, "generated", "dungeon-catalog.json");
const outDir = path.join(root, "client");
const outJs = path.join(outDir, "crows-dungeon-cleaner.js");

// Keep in sync with src/dungeonCellFilter.ts
const DUNGEON_TOKEN =
  /(mine|caves?|ruins?|fort|barrows?|tombs?|crypts?|cairns?|sanctums?|catacombs?|redoubts?|lairs?|hideouts?|dungeons?|labyrinth|blackreach|dimhollow|skuldafn|apocrypha|sovngarde|bleakfalls|embershard|swindlers?den|\bden\d*\b|haltedstream|dustmans?cairn|forsakencave|shadowgreen|northwatch|cidhna|understone|shipwrecks?|wrecks?|grottos?|hollows?|sewers?|dwemer|nordic|reachcliff|yngol|yngvild|volskygge|forelhost|highgate|snapleg|cronvangr|darklight|lostvalley|bloodlet|brokenoath|blindcliff|brinewater|cragwallow|drelas|faldars|gallowsrock|honeystrand|ilinalta|ironback|kagrenzel|knifepoint|liarsretreat|lostknife|mossmother|orocs|pinewatch|rebels?cairn|shriekwind|sightless|silentmoons|southfringe|steepfall|sunderstone|talkingstone|trevas|valtheim|whiteriverwatch|wolfskull|anisescabin|ustengrav|saarthal|volunruud|ragnvald|irkngthand|alftand|mzinchaleft|mzulft|bthardamz|raldbthar|arkngthamz|hillgrund|korvanjund|potemas|rannveig|shroudhearth|silverdrift|snowveil|angarvunde|arcwind|autumnshade|boulderfall|brokenfang|brokenhelm|broodlair|clearpine|crackedtusk|crystaldrift|deadcrone|deepwood|driftshade|duskglow|fellglow|greywater|haemars|halldirs|hob|hunter|lostecho|mistwatch|morvunskar|nilheim|orotheim|redoran|robbers|serpents|shimmermist|stonycreek|tolvalds|valthume|\bcamp\d+)/i;

const SETTLEMENT_BUILDING =
  /(house|inn|farm|trader|warmaidens?|belethor|banneredmare|jorrvaskr|dragonsreach|palace|temple|guardhouse|longhouse|college|shop|store|sleepinggiant|frozenhearth|moorside|frostfruit|winking|beeandbarb|silverblood|arnleif|bitsand|breezehome|proudspire|severin|alchem|apothec|blacksmith|generalgoods|marketplace|jarls|manor|cottage|\bhome\b|barracks|hallof|dragonsreach|carlotta|arcadia|ulfric|bluepalace|drunkenhuntsman|understonekeep|hallofthedead)/i;

function isWildernessDungeonCell(editorId) {
  const id = String(editorId || "").trim();
  if (!id) return false;
  if (/^WIDeadBodyCleanupCell$/i.test(id)) return false;
  if (SETTLEMENT_BUILDING.test(id)) return false;
  return DUNGEON_TOKEN.test(id);
}

const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
const loadOrder = (catalog.loadOrder || []).map((n) => String(n).toLowerCase());

function formIdFromDesc(desc) {
  const s = String(desc || "").trim();
  const i = s.lastIndexOf(":");
  if (i <= 0) return null;
  const localHex = s.slice(0, i);
  const plugin = s.slice(i + 1).toLowerCase();
  const local = parseInt(localHex, 16);
  if (!Number.isFinite(local) || local <= 0) return null;
  const idx = loadOrder.indexOf(plugin);
  if (idx < 0) return null;
  return ((idx & 0xff) << 24) | (local & 0xffffff);
}

const anchorIds = new Set();
const cellIds = new Set();
let keptCells = 0;
let droppedCells = 0;
for (const cell of catalog.cells || []) {
  if (!isWildernessDungeonCell(cell.editorId)) {
    droppedCells += 1;
    continue;
  }
  keptCells += 1;
  const cellId = formIdFromDesc(cell.cellFormDesc);
  if (cellId != null && cellId < 0xff000000) cellIds.add(cellId);
  for (const a of cell.anchors || []) {
    const id = formIdFromDesc(a.referenceFormDesc);
    if (id != null && id < 0xff000000) anchorIds.add(id);
  }
}

const anchors = [...anchorIds].sort((a, b) => a - b);
const cells = [...cellIds].sort((a, b) => a - b);
fs.mkdirSync(outDir, { recursive: true });

const js = `/**
 * Crows NPC cleaner — disable+validate local ACHR ghosts (npcEnabled:false).
 * All interiors: sweep nearby vanilla actors. Dungeon cells: also cycle catalog anchors.
 * Generated from dungeon-catalog.json (${keptCells} dungeon cells, ${droppedCells} settlements skipped, ${anchors.length} anchors).
 * Do not edit by hand — run: node scripts/generate-dungeon-cleaner-client.js
 */
/* eslint-disable */
// @ts-nocheck
(function crowsDungeonCleaner() {
  var LOG = "[CROWS_DUNGEON_CLEANER]";
  var ANCHORS = [${anchors.map((n) => "0x" + n.toString(16)).join(",")}];
  var CELLS = [${cells.map((n) => "0x" + n.toString(16)).join(",")}];
  var byAnchor = null;
  var byCell = null;
  var cursor = 0;
  var disabledCount = 0;
  var lastLog = 0;

  function sp() {
    return typeof skyrimPlatform !== "undefined" ? skyrimPlatform : null;
  }

  function log(msg) {
    try {
      var p = sp();
      if (p && p.printConsole) p.printConsole(LOG + " " + msg);
    } catch (_) {}
  }

  function ensureMaps() {
    if (byAnchor && byCell) return;
    byAnchor = {};
    byCell = {};
    for (var i = 0; i < ANCHORS.length; i++) byAnchor[ANCHORS[i]] = 1;
    for (var j = 0; j < CELLS.length; j++) byCell[CELLS[j]] = 1;
  }

  function playerInCatalogCell(pc) {
    try {
      var cell = pc.getParentCell && pc.getParentCell();
      if (!cell) return false;
      var id = cell.getFormID && cell.getFormID();
      return !!(id && byCell[id]);
    } catch (_) {
      return false;
    }
  }

  function playerInInterior(pc) {
    try {
      var cell = pc.getParentCell && pc.getParentCell();
      if (!cell || typeof cell.isInterior !== "function") return false;
      return !!cell.isInterior();
    } catch (_) {
      return false;
    }
  }

  /** disable → re-resolve form → if still valid & enabled, force disableNoWait/alpha/block */
  function tryDisableActor(actor) {
    var p = sp();
    if (!p || !actor) return false;
    try {
      var formId = actor.getFormID();
      if (!formId || formId >= 0xff000000) return false;
      if (formId === 0x14) return false;
      if (actor.isDisabled && actor.isDisabled()) return false;
      var refr = p.ObjectReference.from(actor);
      if (!refr) return false;
      if (typeof refr.disable === "function") {
        refr.disable(false);
      } else if (typeof refr.disableNoWait === "function") {
        refr.disableNoWait(true);
      } else {
        return false;
      }
      // validate: form still resolves after disable?
      var again = p.Game.getFormEx(formId);
      var ac = again ? p.Actor.from(again) : null;
      if (ac) {
        try {
          if (typeof ac.isDisabled === "function" && !ac.isDisabled()) {
            var r2 = p.ObjectReference.from(ac);
            if (r2 && typeof r2.disableNoWait === "function") r2.disableNoWait(true);
          }
        } catch (_) {}
        try {
          if (typeof ac.setAlpha === "function") ac.setAlpha(0, false);
        } catch (_) {}
        try {
          if (typeof ac.blockActivation === "function") ac.blockActivation(true);
        } catch (_) {}
        try {
          if (typeof ac.delete === "function" && !(ac.isInDialogueWithPlayer && ac.isInDialogueWithPlayer())) {
            ac.delete();
          }
        } catch (_) {}
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function tryDisableFormId(formId) {
    var p = sp();
    if (!p || !p.Game || !p.Actor) return false;
    try {
      var form = p.Game.getFormEx(formId);
      if (!form) return false;
      var actor = p.Actor.from(form);
      if (!actor) return false;
      return tryDisableActor(actor);
    } catch (_) {
      return false;
    }
  }

  function onUpdate() {
    ensureMaps();
    var p = sp();
    if (!p || !p.Game) return;
    var pc = p.Game.getPlayer && p.Game.getPlayer();
    if (!pc) return;

    var inDungeon = playerInCatalogCell(pc);
    var inInterior = playerInInterior(pc);

    try {
      if (typeof p.Game.findRandomActor === "function") {
        // Any interior: scrub local vanilla ghosts (cities, inns, houses).
        // Dungeons: heavier sweep. Exterior: only known dungeon anchors.
        var rounds = inDungeon ? 32 : inInterior ? 24 : 8;
        var radius = inDungeon || inInterior ? 8192 : 4096;
        for (var r = 0; r < rounds; r++) {
          var actor = p.Game.findRandomActor(
            pc.getPositionX(),
            pc.getPositionY(),
            pc.getPositionZ(),
            radius
          );
          if (!actor) continue;
          var aid = actor.getFormID();
          if (aid >= 0xff000000) continue;
          if (!inDungeon && !inInterior && !byAnchor[aid]) continue;
          if (tryDisableActor(actor)) disabledCount += 1;
        }
      }
    } catch (_) {}

    var budget = inDungeon ? 48 : inInterior ? 8 : 16;
    var n = ANCHORS.length;
    if (n > 0 && (inDungeon || !inInterior)) {
      for (var b = 0; b < budget; b++) {
        var id = ANCHORS[cursor % n];
        cursor = (cursor + 1) % n;
        if (tryDisableFormId(id)) disabledCount += 1;
      }
    }

    var now = Date.now();
    if (disabledCount > 0 && now - lastLog > 5000) {
      log(
        "disabled=" +
          disabledCount +
          " cells=" +
          CELLS.length +
          " anchors=" +
          n +
          " inDungeon=" +
          inDungeon +
          " inInterior=" +
          inInterior
      );
      lastLog = now;
      disabledCount = 0;
    }
  }

  function start() {
    var p = sp();
    if (!p || typeof p.on !== "function") {
      log("skyrimPlatform.on missing — idle");
      return;
    }
    ensureMaps();
    p.on("update", onUpdate);
    log("started cells=" + CELLS.length + " anchors=" + ANCHORS.length + " mode=disable+valid interiors");
  }

  start();
})();
`;

fs.writeFileSync(outJs, js, "utf8");
console.log(
  "Wrote",
  outJs,
  "dungeonCells=",
  keptCells,
  "skippedSettlements=",
  droppedCells,
  "anchors=",
  anchors.length
);
