import type { CatalogAnchor } from "./catalogTypes";
import { normalizeFormDesc } from "./formDesc";
import { minDistanceToPoints, type Vec3 } from "./spatial/distance";
import type {
  PlannedDungeonMob,
  ProgressiveSpawnConfig,
} from "./types";

export interface ProgressiveSelectInput {
  planned: PlannedDungeonMob[];
  anchorsByRef: Map<string, CatalogAnchor>;
  playerPositions: Vec3[];
  maxActiveMobs: number;
  activeAliveCount: number;
  config: Pick<
    ProgressiveSpawnConfig,
    "minSpawnDistance" | "maxSpawnDistance"
  >;
}

export interface ProgressiveSelectResult {
  slots: number[];
  usedFallback: boolean;
  reasons: Record<number, string>;
}

/**
 * Pick up to `capacity` pending planned mobs to materialize.
 * Prefers anchors in [min, max] distance to nearest player in cell.
 * Fallback: if no active alive and nothing in band, pick nearest pending
 * (still prefer >= min when possible).
 */
export function selectProgressiveSpawnSlots(
  input: ProgressiveSelectInput,
): ProgressiveSelectResult {
  const capacity = Math.max(0, input.maxActiveMobs - input.activeAliveCount);
  if (capacity <= 0) {
    return { slots: [], usedFallback: false, reasons: {} };
  }

  const pending = input.planned.filter((p) => p.status === "PENDING");
  if (!pending.length) {
    return { slots: [], usedFallback: false, reasons: {} };
  }

  const scored: Array<{
    slot: number;
    distance: number;
    inBand: boolean;
    belowMin: boolean;
  }> = [];
  const reasons: Record<number, string> = {};

  for (const p of pending) {
    const anchor = input.anchorsByRef.get(
      normalizeFormDesc(p.anchorReference),
    );
    if (!anchor) {
      reasons[p.slot] = "anchor_missing";
      continue;
    }
    const distance = minDistanceToPoints(anchor.position, input.playerPositions);
    const belowMin = distance < input.config.minSpawnDistance;
    const aboveMax = distance > input.config.maxSpawnDistance;
    const inBand = !belowMin && !aboveMax && Number.isFinite(distance);
    scored.push({
      slot: p.slot,
      distance,
      inBand,
      belowMin,
    });
    if (belowMin) reasons[p.slot] = "below_min_distance";
    else if (aboveMax) reasons[p.slot] = "above_max_distance";
    else if (!Number.isFinite(distance)) reasons[p.slot] = "no_player_pos";
    else reasons[p.slot] = "in_band";
  }

  const inBand = scored
    .filter((s) => s.inBand)
    .sort((a, b) => a.distance - b.distance);

  if (inBand.length > 0) {
    return {
      slots: inBand.slice(0, capacity).map((s) => s.slot),
      usedFallback: false,
      reasons,
    };
  }

  // Soft-lock fallback: only when nothing alive and pending remain.
  if (input.activeAliveCount === 0 && pending.length > 0) {
    const preferMin = scored
      .filter((s) => !s.belowMin)
      .sort((a, b) => a.distance - b.distance);
    const pool =
      preferMin.length > 0
        ? preferMin
        : [...scored].sort((a, b) => a.distance - b.distance);
    const chosen = pool.slice(0, Math.min(capacity, 1));
    for (const c of chosen) {
      reasons[c.slot] = "fallback_nearest";
    }
    return {
      slots: chosen.map((s) => s.slot),
      usedFallback: chosen.length > 0,
      reasons,
    };
  }

  return { slots: [], usedFallback: false, reasons };
}

export function buildAnchorsByRef(
  anchors: CatalogAnchor[],
): Map<string, CatalogAnchor> {
  const map = new Map<string, CatalogAnchor>();
  for (const a of anchors) {
    map.set(normalizeFormDesc(a.referenceFormDesc), a);
  }
  return map;
}

export function countActiveAlivePlanned(
  planned: PlannedDungeonMob[],
  runMobs: Array<{ formId: number; dead: boolean }>,
  isDisabled?: (formId: number) => boolean,
): number {
  const byForm = new Map(runMobs.map((m) => [m.formId, m]));
  let n = 0;
  for (const p of planned) {
    if (p.status !== "SPAWNED" || p.formId == null) continue;
    const mob = byForm.get(p.formId);
    if (!mob || mob.dead) continue;
    if (isDisabled?.(p.formId)) continue;
    n += 1;
  }
  return n;
}

export function progressiveClearReady(args: {
  targetMobCount: number;
  planned: PlannedDungeonMob[];
  runMobs: Array<{ dead: boolean; generation: number }>;
  generation: number;
}): boolean {
  const pending = args.planned.filter((p) => p.status === "PENDING").length;
  const failed = args.planned.filter((p) => p.status === "FAILED").length;
  if (pending > 0 || failed > 0) return false;
  const spawned = args.planned.filter((p) =>
    p.status === "SPAWNED" || p.status === "DONE",
  ).length;
  if (spawned < args.targetMobCount) return false;
  const current = args.runMobs.filter((m) => m.generation === args.generation);
  if (current.length < args.targetMobCount) return false;
  return current.every((m) => m.dead);
}

export function progressiveSummaryKey(args: {
  target: number;
  spawned: number;
  alive: number;
  dead: number;
  pending: number;
  disabledCorpses: number;
}): string {
  return [
    args.target,
    args.spawned,
    args.alive,
    args.dead,
    args.pending,
    args.disabledCorpses,
  ].join("|");
}

export function defaultProgressiveSpawnConfig(
  partial?: Partial<import("./types").ProgressiveSpawnConfig>,
): import("./types").ProgressiveSpawnConfig {
  return {
    maxActiveMobs: partial?.maxActiveMobs ?? 6,
    minSpawnDistance: partial?.minSpawnDistance ?? 800,
    maxSpawnDistance: partial?.maxSpawnDistance ?? 5000,
    spawnCheckMs: partial?.spawnCheckMs ?? 750,
    corpseCleanupDelaySeconds: partial?.corpseCleanupDelaySeconds ?? 10,
    maxSpawnRetries: partial?.maxSpawnRetries ?? 2,
    recovery: partial?.recovery,
  };
}
