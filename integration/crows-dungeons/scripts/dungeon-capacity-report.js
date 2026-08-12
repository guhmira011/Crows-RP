/**
 * Capacity report for dungeon-catalog cells (wilderness filter).
 * Usage: npm run dungeon:capacity-report
 */
const fs = require("fs");
const path = require("path");

const catalogPath = path.join(
  __dirname,
  "..",
  "generated",
  "dungeon-catalog.json",
);
const { isWildernessDungeonCell } = require("../dist/src/dungeonCellFilter");

const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
const cells = (catalog.cells || []).filter((c) =>
  isWildernessDungeonCell(c.editorId),
);

const buckets = {
  "0-1": 0,
  "2-3": 0,
  "4-5": 0,
  "6-7": 0,
  "8-9": 0,
  "10-11": 0,
  "12+": 0,
};

const support = {
  TINY: 0,
  VERY_EASY: 0,
  EASY: 0,
  MEDIUM: 0,
  HARD: 0,
  VERY_HARD: 0,
};

for (const cell of cells) {
  const n = (cell.anchors || []).length;
  if (n <= 1) buckets["0-1"] += 1;
  else if (n <= 3) buckets["2-3"] += 1;
  else if (n <= 5) buckets["4-5"] += 1;
  else if (n <= 7) buckets["6-7"] += 1;
  else if (n <= 9) buckets["8-9"] += 1;
  else if (n <= 11) buckets["10-11"] += 1;
  else buckets["12+"] += 1;

  if (n >= 2) support.TINY += 1;
  if (n >= 4) support.VERY_EASY += 1;
  if (n >= 6) support.EASY += 1;
  if (n >= 8) support.MEDIUM += 1;
  if (n >= 10) support.HARD += 1;
  if (n >= 12) support.VERY_HARD += 1;
}

console.log(`Wilderness dungeon cells: ${cells.length}`);
console.log("Anchor buckets:");
for (const [k, v] of Object.entries(buckets)) {
  const pct = cells.length ? ((v / cells.length) * 100).toFixed(1) : "0.0";
  console.log(`  ${k.padEnd(8)} ${v} (${pct}%)`);
}
console.log("\nCells supporting capacity/difficulty (by min anchors):");
const mins = {
  TINY: 2,
  VERY_EASY: 4,
  EASY: 6,
  MEDIUM: 8,
  HARD: 10,
  VERY_HARD: 12,
};
for (const [k, v] of Object.entries(support)) {
  const pct = cells.length ? ((v / cells.length) * 100).toFixed(1) : "0.0";
  console.log(
    `  ${k.padEnd(10)} >=${String(mins[k]).padStart(2)}  ${v} (${pct}%)`,
  );
}

const out = path.join(
  __dirname,
  "..",
  "generated",
  "dungeon-capacity-report.json",
);
fs.writeFileSync(
  out,
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      cells: cells.length,
      buckets,
      support,
      mins,
    },
    null,
    2,
  ),
);
console.log("\nwrote", out);
