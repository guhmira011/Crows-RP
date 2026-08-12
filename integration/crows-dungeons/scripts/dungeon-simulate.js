/**
 * Simulate RandomPresetSelector distribution for N runs.
 * Usage: npm run dungeon:simulate -- --anchors 8 --runs 10000 [--seed 1]
 */
const fs = require("fs");
const path = require("path");

// Built JS paths
const {
  RandomPresetSelector,
} = require("../dist/src/RandomPresetSelector");
const { SeededRandom } = require("../dist/src/rng");
const { loadDifficultiesFile } = require("../dist/src/difficultyLoader");
const { loadRandomPresetsFromDir } = require("../dist/src/difficultyLoader");

function arg(name, def) {
  const i = process.argv.indexOf(name);
  if (i < 0) return def;
  return process.argv[i + 1] ?? def;
}

const anchors = Number(arg("--anchors", "8"));
const runs = Number(arg("--runs", "10000"));
const seed = Number(arg("--seed", "1"));

const root = path.join(__dirname, "..");
const difficulties = loadDifficultiesFile(
  path.join(root, "config", "dungeons", "difficulties.json"),
);
const presets = loadRandomPresetsFromDir(
  path.join(root, "config", "dungeons", "presets"),
);

const selector = new RandomPresetSelector({
  presets,
  difficulties,
  random: new SeededRandom(seed),
  selectionSeed: seed,
});

const byDiff = new Map();
const byPreset = new Map();
let fails = 0;
let last = null;
for (let i = 0; i < runs; i++) {
  const r = selector.select(anchors, last);
  if (!r.ok) {
    fails += 1;
    continue;
  }
  last = r.preset.id;
  byDiff.set(r.difficulty, (byDiff.get(r.difficulty) || 0) + 1);
  byPreset.set(r.preset.id, (byPreset.get(r.preset.id) || 0) + 1);
}

const ok = runs - fails;
console.log(`Anchors: ${anchors}`);
console.log(`Runs: ${runs} (ok=${ok} fail=${fails}) seed=${seed}`);
console.log("");
const names = {
  1: "VERY_EASY",
  2: "EASY",
  3: "MEDIUM",
  4: "HARD",
  5: "VERY_HARD",
};
for (const id of [1, 2, 3, 4, 5]) {
  const n = byDiff.get(id) || 0;
  const pct = ok ? ((n / ok) * 100).toFixed(1) : "0.0";
  console.log(`${names[id].padEnd(10)} ${pct}%`);
}
console.log("\nPreset distribution:\n");
[...byPreset.entries()]
  .sort((a, b) => b[1] - a[1])
  .forEach(([id, n]) => {
    const pct = ok ? ((n / ok) * 100).toFixed(1) : "0.0";
    console.log(`${id.padEnd(22)} ${String(n).padStart(5)}  ${pct}%`);
  });
