/**
 * Simulate RandomPresetSelector distribution and fill-all mob composition.
 *
 * Usage:
 *   npm run dungeon:simulate -- --anchors 8 --runs 10000
 *   npm run dungeon:simulate -- --anchors 4 --difficulty HARD --runs 100
 *   npm run dungeon:simulate -- --anchors 2,4,8,12,30 --runs 100000
 */
const path = require("path");

const {
  RandomPresetSelector,
} = require("../dist/src/RandomPresetSelector");
const { SeededRandom } = require("../dist/src/rng");
const {
  loadDifficultiesFile,
  loadRandomPresetsFromDir,
} = require("../dist/src/difficultyLoader");
const {
  selectMobsForAnchors,
  countByRank,
  countByTemplate,
} = require("../dist/src/DungeonMobSelector");

function arg(name, def) {
  const i = process.argv.indexOf(name);
  if (i < 0) return def;
  return process.argv[i + 1] ?? def;
}

function hasFlag(name) {
  return process.argv.includes(name);
}

const DIFF_NAMES = {
  1: "VERY_EASY",
  2: "EASY",
  3: "MEDIUM",
  4: "HARD",
  5: "VERY_HARD",
};
const NAME_TO_ID = Object.fromEntries(
  Object.entries(DIFF_NAMES).map(([k, v]) => [v, Number(k)]),
);

const anchorsArg = String(arg("--anchors", "8"));
const runs = Number(arg("--runs", "10000"));
const seed = Number(arg("--seed", "1"));
const forceDiffName = arg("--difficulty", null);

const root = path.join(__dirname, "..");
const difficulties = loadDifficultiesFile(
  path.join(root, "config", "dungeons", "difficulties.json"),
);
const presets = loadRandomPresetsFromDir(
  path.join(root, "config", "dungeons", "presets"),
);

const anchorList = anchorsArg
  .split(",")
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isFinite(n) && n >= 0);

function simulateDistribution(anchors) {
  const selector = new RandomPresetSelector({
    presets,
    difficulties,
    random: new SeededRandom(seed + anchors * 17),
    selectionSeed: seed + anchors * 17,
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
  console.log(`\n========== Anchors: ${anchors} ==========`);
  console.log(`Runs: ${runs} (ok=${ok} fail=${fails}) seed=${seed}`);
  console.log(`Average mobs/run: ${anchors} (fill-all = anchors)`);
  console.log("");
  for (const id of [1, 2, 3, 4, 5]) {
    const n = byDiff.get(id) || 0;
    const pct = ok ? ((n / ok) * 100).toFixed(1) : "0.0";
    console.log(`${DIFF_NAMES[id].padEnd(10)} ${pct}%`);
  }
  if (hasFlag("--presets") || anchorList.length === 1) {
    console.log("\nPreset distribution:\n");
    [...byPreset.entries()]
      .sort((a, b) => b[1] - a[1])
      .forEach(([id, n]) => {
        const pct = ok ? ((n / ok) * 100).toFixed(1) : "0.0";
        console.log(`${id.padEnd(22)} ${String(n).padStart(5)}  ${pct}%`);
      });
  }
  return { anchors, byDiff, ok, fails };
}

function simulateComposition(anchors, difficultyName) {
  const diffId = NAME_TO_ID[String(difficultyName).toUpperCase()];
  if (!diffId) {
    console.error("Unknown difficulty:", difficultyName);
    process.exit(1);
  }
  const diff = difficulties.find((d) => d.id === diffId);
  const pool = presets.filter(
    (p) => (p.maximumDifficulty ?? 5) >= diffId && p.pools,
  );
  if (!pool.length) {
    console.error("No presets for", difficultyName);
    process.exit(1);
  }

  console.log(`\n========== Fill-all composition ==========`);
  console.log(`Anchors: ${anchors}`);
  console.log(`Difficulty: ${difficultyName} (id=${diffId})`);
  console.log(`Average mobs/run: ${anchors} (always = anchors)`);
  console.log(`Runs: ${runs}\n`);

  const rankTotals = {};
  const templateTotals = {};
  let sample = null;

  for (let i = 0; i < runs; i++) {
    const rng = new SeededRandom(seed + i * 31 + anchors);
    const totalW = pool.reduce((s, p) => s + p.weight, 0);
    let roll = rng.next() * totalW;
    let preset = pool[0];
    for (const p of pool) {
      roll -= p.weight;
      if (roll <= 0) {
        preset = p;
        break;
      }
    }
    const mobs = selectMobsForAnchors({
      preset,
      difficulty: diff,
      anchorCount: anchors,
      random: new SeededRandom(seed + i * 97),
    });
    assertMobs(mobs, anchors);
    const ranks = countByRank(mobs);
    const templates = countByTemplate(mobs);
    for (const [k, v] of Object.entries(ranks)) {
      rankTotals[k] = (rankTotals[k] || 0) + v;
    }
    for (const [k, v] of Object.entries(templates)) {
      templateTotals[k] = (templateTotals[k] || 0) + v;
    }
    if (!sample) {
      sample = { preset, mobs, ranks, templates };
    }
  }

  const totalMobs = runs * anchors;
  if (sample) {
    console.log("Sample composition:");
    console.log(`  Preset: ${sample.preset.id}`);
    console.log(`  Mobs: ${sample.mobs.length}`);
    console.log(`  Ranks: ${JSON.stringify(sample.ranks)}`);
    console.log(`  Templates: ${JSON.stringify(sample.templates)}`);
  }

  console.log("\nAverage rank composition (share of mobs):");
  Object.keys(rankTotals)
    .sort((a, b) => Number(a) - Number(b))
    .forEach((k) => {
      const pct = ((rankTotals[k] / totalMobs) * 100).toFixed(1);
      console.log(`  rank ${k}: ${pct}%`);
    });

  console.log("\nTop templates:");
  [...Object.entries(templateTotals)]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .forEach(([id, n]) => {
      const pct = ((n / totalMobs) * 100).toFixed(1);
      console.log(`  ${id.padEnd(28)} ${pct}%`);
    });
}

function assertMobs(mobs, anchors) {
  if (!Array.isArray(mobs) || mobs.length !== anchors) {
    throw new Error(
      `expected ${anchors} mobs, got ${mobs && mobs.length}`,
    );
  }
}

if (forceDiffName) {
  for (const a of anchorList) {
    simulateComposition(a, forceDiffName);
  }
} else {
  for (const a of anchorList) {
    simulateDistribution(a);
  }
}
