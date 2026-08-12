/**
 * Promote curated SAFE Enc* enemies into crows-monsters templates.json.
 * Does not wipe existing templates — merges by templateId.
 *
 * Usage: node scripts/sync-safe-templates.js
 */
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const catalogPath = path.join(root, "generated", "enemy-catalog.json");
const templatesPath = path.join(root, "config", "monsters", "templates.json");

/** Curated promotions: templateId → preferred EditorId (must be SAFE in catalog). */
const PROMOTIONS = [
  { templateId: "skeever", editorId: "EncSkeever", displayName: "Skeever", baseXp: 25, xpPerLevel: 5 },
  { templateId: "wolf", editorId: "EncWolf", displayName: "Wolf", baseXp: 40, xpPerLevel: 8 },
  { templateId: "ice_wolf", editorId: "EncWolfIce", displayName: "Ice Wolf", baseXp: 55, xpPerLevel: 10 },
  { templateId: "mudcrab", editorId: "EncMudcrabMedium", displayName: "Mudcrab", baseXp: 20, xpPerLevel: 4 },
  { templateId: "bear", editorId: "EncBear", displayName: "Bear", baseXp: 80, xpPerLevel: 12 },
  { templateId: "cave_bear", editorId: "EncBearCave", displayName: "Cave Bear", baseXp: 100, xpPerLevel: 14 },
  { templateId: "snow_bear", editorId: "EncBearSnow", displayName: "Snow Bear", baseXp: 110, xpPerLevel: 14 },
  { templateId: "sabre_cat", editorId: "EncSabreCat", displayName: "Sabre Cat", baseXp: 90, xpPerLevel: 12 },
  { templateId: "snow_sabre_cat", editorId: "EncSabreCatSnow", displayName: "Snowy Sabre Cat", baseXp: 120, xpPerLevel: 15 },
  { templateId: "spider", editorId: "EncFrostbiteSpider", displayName: "Frostbite Spider", baseXp: 45, xpPerLevel: 8 },
  { templateId: "giant_spider", editorId: "EncFrostbiteSpiderGiant", displayName: "Giant Frostbite Spider", baseXp: 90, xpPerLevel: 12 },
  { templateId: "troll", editorId: "EncTroll", displayName: "Troll", baseXp: 120, xpPerLevel: 15 },
  { templateId: "frost_troll", editorId: "EncTrollFrost", displayName: "Frost Troll", baseXp: 150, xpPerLevel: 18 },
  { templateId: "draugr", editorId: "EncDraugr01Melee1HHeadM00", displayName: "Draugr", baseXp: 50, xpPerLevel: 8 },
  { templateId: "draugr_restless", editorId: "EncDraugr02Melee1HHeadM00", displayName: "Restless Draugr", baseXp: 70, xpPerLevel: 10 },
  { templateId: "draugr_wight", editorId: "EncDraugr03Melee1HHeadM00", displayName: "Draugr Wight", baseXp: 95, xpPerLevel: 12 },
  { templateId: "draugr_scourge", editorId: "EncDraugr04Melee1HHeadM00", displayName: "Draugr Scourge", baseXp: 130, xpPerLevel: 15 },
  { templateId: "draugr_deathlord", editorId: "EncDraugr05Melee1HHeadM00", displayName: "Draugr Deathlord", baseXp: 180, xpPerLevel: 20 },
  { templateId: "falmer", editorId: "EncFalmer01MeleeA", displayName: "Falmer", baseXp: 55, xpPerLevel: 9 },
  { templateId: "falmer_skulker", editorId: "EncFalmer02Melee", displayName: "Falmer Skulker", baseXp: 75, xpPerLevel: 11 },
  { templateId: "falmer_gloom", editorId: "EncFalmer03Melee", displayName: "Falmer Gloomlurker", baseXp: 100, xpPerLevel: 13 },
  { templateId: "falmer_night", editorId: "EncFalmer04Melee", displayName: "Falmer Nightprowler", baseXp: 130, xpPerLevel: 15 },
  { templateId: "falmer_shadow", editorId: "EncFalmer05Melee", displayName: "Falmer Shadowmaster", baseXp: 170, xpPerLevel: 18 },
  { templateId: "chaurus", editorId: "EncChaurus", displayName: "Chaurus", baseXp: 80, xpPerLevel: 12 },
  { templateId: "chaurus_reaper", editorId: "EncChaurusReaper", displayName: "Chaurus Reaper", baseXp: 120, xpPerLevel: 15 },
  { templateId: "dwarven_spider_worker", editorId: "EncDwarvenSpider01", displayName: "Dwarven Spider Worker", baseXp: 40, xpPerLevel: 6 },
  { templateId: "dwarven_spider", editorId: "EncDwarvenSpider02", displayName: "Dwarven Spider", baseXp: 60, xpPerLevel: 9 },
  { templateId: "dwarven_spider_guardian", editorId: "EncDwarvenSpider03", displayName: "Dwarven Spider Guardian", baseXp: 90, xpPerLevel: 12 },
  { templateId: "dwarven_sphere", editorId: "EncDwarvenSphere01", displayName: "Dwarven Sphere", baseXp: 100, xpPerLevel: 14 },
  { templateId: "dwarven_sphere_guardian", editorId: "EncDwarvenSphere02", displayName: "Dwarven Sphere Guardian", baseXp: 140, xpPerLevel: 16 },
  { templateId: "dwarven_centurion", editorId: "EncDwarvenCenturion01", displayName: "Dwarven Centurion", baseXp: 220, xpPerLevel: 22 },
  { templateId: "spriggan", editorId: "EncSpriggan", displayName: "Spriggan", baseXp: 70, xpPerLevel: 10 },
  { templateId: "atronach_flame", editorId: "EncAtronachFlame", displayName: "Flame Atronach", baseXp: 80, xpPerLevel: 12 },
  { templateId: "atronach_frost", editorId: "EncAtronachFrost", displayName: "Frost Atronach", baseXp: 110, xpPerLevel: 14 },
  { templateId: "atronach_storm", editorId: "EncAtronachStorm", displayName: "Storm Atronach", baseXp: 150, xpPerLevel: 18 },
  { templateId: "forsworn", editorId: "EncForsworn00Template", displayName: "Forsworn", baseXp: 50, xpPerLevel: 8 },
];

function formIdHex(desc) {
  const hex = String(desc).split(":")[0];
  return "0x" + hex.padStart(8, "0");
}

function main() {
  if (!fs.existsSync(catalogPath)) {
    console.error("Missing enemy-catalog.json — run: npm run monsters:enemy-catalog");
    process.exit(1);
  }
  const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
  const byEditor = new Map();
  for (const e of catalog.entries || []) {
    if (e.editorId) byEditor.set(e.editorId, e);
  }

  const existing = fs.existsSync(templatesPath)
    ? JSON.parse(fs.readFileSync(templatesPath, "utf8"))
    : { templates: [] };
  const map = new Map();
  for (const t of existing.templates || []) map.set(t.templateId, t);

  const added = [];
  const skipped = [];
  for (const p of PROMOTIONS) {
    const e = byEditor.get(p.editorId);
    if (!e || e.spawnSafety !== "SAFE") {
      skipped.push(p.templateId + " (" + p.editorId + ")");
      continue;
    }
    map.set(p.templateId, {
      templateId: p.templateId,
      displayName: p.displayName,
      baseFormId: formIdHex(e.baseFormDesc),
      baseFormDesc: e.baseFormDesc,
      baseXp: p.baseXp,
      xpPerLevel: p.xpPerLevel,
      family: e.family,
      rank: e.rank,
      maxPerRun: e.maxPerRun,
      sourceEditorId: e.editorId,
    });
    added.push(p.templateId);
  }

  const templates = [...map.values()].sort((a, b) =>
    a.templateId.localeCompare(b.templateId),
  );
  fs.mkdirSync(path.dirname(templatesPath), { recursive: true });
  fs.writeFileSync(
    templatesPath,
    JSON.stringify({ templates }, null, 2) + "\n",
    "utf8",
  );
  console.log("synced", added.length, "templates →", templatesPath);
  if (skipped.length) console.log("skipped (not SAFE):", skipped.join(", "));
}

main();
