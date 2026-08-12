/**
 * Simulate dungeon reward generation for N runs.
 * Usage:
 *   npm run dungeon:reward-simulate -- --difficulty MEDIUM --runs 10000
 *   npm run dungeon:reward-simulate -- --all --runs 10000
 */
const path = require("path");
const {
  DungeonRewardService,
  loadRewardConfigBundle,
  defaultRewardsDir,
  DIFFICULTY_NAMES,
  SeededRandom,
} = require("../dist/src/index");

function arg(name, def) {
  const i = process.argv.indexOf(name);
  if (i < 0) return def;
  return process.argv[i + 1] ?? def;
}

function hasFlag(name) {
  return process.argv.includes(name);
}

const runs = Number(arg("--runs", "10000"));
const seed = Number(arg("--seed", "1"));
const all = hasFlag("--all");
const difficultyArg = String(arg("--difficulty", "MEDIUM")).toUpperCase();

const root = path.join(__dirname, "..");
const bundle = loadRewardConfigBundle(defaultRewardsDir(root));
const service = new DungeonRewardService(bundle);

const difficulties = all
  ? [...require("../dist/src/rewards/types").DIFFICULTY_NAMES]
  : [difficultyArg];

function simulateOne(difficulty, runsN, baseSeed) {
  let totalItems = 0;
  let totalGold = 0;
  const rarityTotals = {
    COMMON: 0,
    UNCOMMON: 0,
    RARE: 0,
    EPIC: 0,
    LEGENDARY: 0,
    RELIC: 0,
  };
  const itemCounts = new Map();

  for (let i = 0; i < runsN; i++) {
    const rewardSeed = (baseSeed + i * 9973) >>> 0;
    const generated = service.generateRewards({
      dungeonId: "sim",
      generation: i + 1,
      presetId: "sim_preset",
      difficulty,
      containers: [
        { containerId: 1, kind: "stash" },
        { containerId: 2, kind: "stash" },
        { containerId: 3, kind: "stash" },
        { containerId: 4, kind: "stash" },
      ],
      seed: rewardSeed,
    });
    totalItems += generated.itemRolls.length;
    totalGold += generated.gold;
    for (const r of Object.keys(rarityTotals)) {
      rarityTotals[r] += generated.rarities[r] || 0;
    }
    for (const item of generated.itemRolls) {
      itemCounts.set(item.itemId, (itemCounts.get(item.itemId) || 0) + 1);
    }
  }

  console.log(`Difficulty: ${difficulty}`);
  console.log(`Runs: ${runsN}`);
  console.log("");
  console.log(`Average item rolls: ${(totalItems / runsN).toFixed(2)}`);
  console.log(`Average gold: ${(totalGold / runsN).toFixed(2)}`);
  console.log("");
  console.log("Rarity:");
  const totalRarity = Object.values(rarityTotals).reduce((a, b) => a + b, 0) || 1;
  for (const r of [
    "COMMON",
    "UNCOMMON",
    "RARE",
    "EPIC",
    "LEGENDARY",
    "RELIC",
  ]) {
    const n = rarityTotals[r];
    const pct = ((n / totalRarity) * 100).toFixed(2);
    console.log(`${r.padEnd(12)} ${String(n).padStart(8)}  ${pct}%`);
  }
  console.log("");
  console.log("Top generated items:");
  [...itemCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .forEach(([id, n]) => {
      console.log(`  ${id.padEnd(28)} ${n}`);
    });
  console.log("");
}

for (const d of difficulties) {
  if (!bundle.difficulties[d]) {
    console.error(`Unknown difficulty: ${d}`);
    process.exit(1);
  }
  simulateOne(d, runs, seed);
  if (difficulties.length > 1) console.log("---\n");
}

// silence unused
void SeededRandom;
void DIFFICULTY_NAMES;
