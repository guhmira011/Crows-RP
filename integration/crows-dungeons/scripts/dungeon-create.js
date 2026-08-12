#!/usr/bin/env node
/**
 * Scaffold a preset dungeon JSON from the generated catalog.
 * Usage: node scripts/dungeon-create.js <cell-or-editor-id> <preset> [out-file]
 */
"use strict";

const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const catalogPath = path.join(root, "generated", "dungeon-catalog.json");
const presetsDir = path.join(root, "config", "dungeons", "presets");

function die(msg) {
  console.error(`[dungeon:create] ${msg}`);
  process.exit(1);
}

const cellArg = process.argv[2];
const presetArg = process.argv[3];
const outArg = process.argv[4];

if (!cellArg || !presetArg) {
  die("usage: npm run dungeon:create -- <cell-or-editor-id> <preset> [out.json]");
}

if (!fs.existsSync(catalogPath)) {
  die(`catalog missing: ${catalogPath} — run npm run dungeon:catalog first`);
}

const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
const want = String(cellArg).trim().toLowerCase();
const cell = (catalog.cells || []).find((c) => {
  const desc = String(c.cellFormDesc || "").toLowerCase();
  const ed = String(c.editorId || "").toLowerCase();
  return desc === want || ed === want;
});
if (!cell) {
  die(`CELL not found in catalog: ${cellArg}`);
}

const presetFile = path.join(presetsDir, `${presetArg}.json`);
if (!fs.existsSync(presetFile)) {
  // allow preset id that doesn't match filename
  const files = fs.readdirSync(presetsDir).filter((f) => f.endsWith(".json"));
  let found = false;
  for (const f of files) {
    const p = JSON.parse(fs.readFileSync(path.join(presetsDir, f), "utf8"));
    if (p.id === presetArg) {
      found = true;
      break;
    }
  }
  if (!found) die(`preset not found: ${presetArg}`);
}

const dungeonId = String(cell.editorId || cellArg)
  .replace(/[^a-zA-Z0-9]+/g, "_")
  .replace(/^_+|_+$/g, "")
  .toLowerCase() || "dungeon_preset";

const doc = {
  dungeons: [
    {
      dungeonId,
      enabled: true,
      mode: "preset",
      cell: cell.cellFormDesc,
      preset: presetArg,
      anchorSelection: { mode: "catalog-order" },
      blockAllContainersInCell: true,
      stashes: [],
      reset: {
        delaySeconds: 120,
        requireEmptyCell: true,
      },
    },
  ],
};

const outPath =
  outArg ||
  path.join(root, "config", "dungeons", `${dungeonId}.json`);

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(doc, null, 2) + "\n", "utf8");
console.log(`[dungeon:create] wrote ${outPath}`);
console.log(
  `[dungeon:create] cell=${cell.cellFormDesc} editorId=${cell.editorId || ""} anchors=${(cell.anchors || []).length} preset=${presetArg}`,
);
