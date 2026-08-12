/**
 * Simulate progressive materialization (no positions / proximity).
 *
 * Usage:
 *   npm run dungeon:progressive-simulate -- --anchors 29 --max-active 6
 */
function arg(name, def) {
  const i = process.argv.indexOf(name);
  if (i < 0) return def;
  return process.argv[i + 1] ?? def;
}

const anchors = Number(arg("--anchors", "29"));
const maxActive = Number(arg("--max-active", "6"));
const killBatch = Number(arg("--kill-batch", "2"));

if (!Number.isFinite(anchors) || anchors < 1) {
  console.error("invalid --anchors");
  process.exit(1);
}
if (!Number.isFinite(maxActive) || maxActive < 1) {
  console.error("invalid --max-active");
  process.exit(1);
}

let pending = anchors;
let spawned = 0;
let alive = 0;
let dead = 0;
const steps = [];

function spawnUpToCap() {
  const room = maxActive - alive;
  if (room <= 0 || pending <= 0) return 0;
  const n = Math.min(room, pending);
  pending -= n;
  spawned += n;
  alive += n;
  return n;
}

const initial = spawnUpToCap();
steps.push({
  event: "initial",
  spawnedThisStep: initial,
  target: anchors,
  maxActive,
  alive,
  dead,
  pending,
  totalSpawned: spawned,
});

let round = 0;
while (pending > 0 || alive > 0) {
  round += 1;
  if (alive <= 0 && pending <= 0) break;
  const kill = Math.min(killBatch, alive);
  alive -= kill;
  dead += kill;
  const added = spawnUpToCap();
  steps.push({
    event: `round_${round}`,
    killed: kill,
    spawnedThisStep: added,
    alive,
    dead,
    pending,
    totalSpawned: spawned,
  });
  if (round > anchors * 3) {
    console.error("simulation runaway");
    process.exit(2);
  }
}

const cleared = spawned === anchors && dead === anchors && pending === 0 && alive === 0;

console.log(
  JSON.stringify(
    {
      target: anchors,
      maxActive,
      initialSpawned: initial,
      peakAlive: maxActive,
      final: { spawned, dead, pending, alive, cleared },
      steps,
    },
    null,
    2,
  ),
);

if (!cleared) process.exit(3);
