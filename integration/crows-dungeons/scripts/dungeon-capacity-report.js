/**
 * Capacity report for dungeon-catalog cells (wilderness filter).
 * Usage: npm run dungeon:capacity-report
 *
 * Physical buckets are informational only — NOT difficulty bands.
 * Valid CELLs: 2+ anchors. Fill-all: average mobs/run = average anchors.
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
const { DEFAULT_MIN_ANCHORS } = require("../dist/src/RandomPresetSelector");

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
  "10-19": 0,
  "20-29": 0,
  "30+": 0,
};

let invalid = 0;
let valid = 0;
let validAnchorSum = 0;

for (const cell of cells) {
  const n = (cell.anchors || []).length;
  if (n <= 1) {
    buckets["0-1"] += 1;
    invalid += 1;
  } else if (n <= 3) {
    buckets["2-3"] += 1;
    valid += 1;
    validAnchorSum += n;
  } else if (n <= 5) {
    buckets["4-5"] += 1;
    valid += 1;
    validAnchorSum += n;
  } else if (n <= 7) {
    buckets["6-7"] += 1;
    valid += 1;
    validAnchorSum += n;
  } else if (n <= 9) {
    buckets["8-9"] += 1;
    valid += 1;
    validAnchorSum += n;
  } else if (n <= 19) {
    buckets["10-19"] += 1;
    valid += 1;
    validAnchorSum += n;
  } else if (n <= 29) {
    buckets["20-29"] += 1;
    valid += 1;
    validAnchorSum += n;
  } else {
    buckets["30+"] += 1;
    valid += 1;
    validAnchorSum += n;
  }
}

const avgAnchors = valid ? validAnchorSum / valid : 0;

console.log(`Wilderness dungeon cells: ${cells.length}`);
console.log(`\nCELLs inválidas (0–1 anchors): ${invalid}`);
console.log(`CELLs válidas (${DEFAULT_MIN_ANCHORS}+ anchors): ${valid}`);
console.log(
  `Average anchors (valid): ${avgAnchors.toFixed(2)} → average mobs/run = ${avgAnchors.toFixed(2)} (fill-all)`,
);
console.log(
  `\n(Difficulty weights are global 20/30/30/15/5 — independent of bucket.)`,
);
console.log("\nPhysical anchor buckets (informational only):");
for (const [k, v] of Object.entries(buckets)) {
  const pct = cells.length ? ((v / cells.length) * 100).toFixed(1) : "0.0";
  console.log(`  ${k.padEnd(8)} ${v} (${pct}%)`);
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
      invalidCells: invalid,
      validCells: valid,
      minAnchorsForValid: DEFAULT_MIN_ANCHORS,
      averageAnchorsValid: avgAnchors,
      averageMobsPerRun: avgAnchors,
      note: "Buckets are physical layout only; difficulty is independent of anchor count. Fill-all: mobs/run = anchors.",
      buckets,
    },
    null,
    2,
  ),
);
console.log("\nwrote", out);
