import { dist3, minDistanceToPoints, type Vec3 } from "./spatial/distance";

export interface MobRecoveryConfig {
  /** Master switch. Default true for preset recovery. */
  enabled: boolean;
  /** Tick throttle (ms). */
  checkMs: number;
  /**
   * If actor Z is this many units below its spawn/anchor Z → void.
   * Default 800.
   */
  voidZDropUnits: number;
  /**
   * Absolute Z floor: below this always void (optional).
   * Default null (disabled).
   */
  voidAbsZBelow: number | null;
  /** Horizontal+vertical distance from spawn beyond which + big Z drop counts. */
  voidMaxDriftUnits: number;
  /** Max void recoveries per planned slot / mob identity. Default 3. */
  maxVoidRecoveries: number;
  /** Player must be within this distance to consider host expected. */
  hostNearbyDistance: number;
  /** Missing from all actorNeighbors this long → reassign nudge. */
  hostMissingMs: number;
  /** Cooldown between host nudges per formId. */
  hostNudgeCooldownMs: number;
}

export function defaultMobRecoveryConfig(
  partial?: Partial<MobRecoveryConfig>,
): MobRecoveryConfig {
  return {
    enabled: partial?.enabled !== false,
    checkMs: partial?.checkMs ?? 1000,
    voidZDropUnits: partial?.voidZDropUnits ?? 800,
    voidAbsZBelow:
      partial?.voidAbsZBelow === undefined ? null : partial.voidAbsZBelow,
    voidMaxDriftUnits: partial?.voidMaxDriftUnits ?? 5000,
    maxVoidRecoveries: partial?.maxVoidRecoveries ?? 3,
    hostNearbyDistance: partial?.hostNearbyDistance ?? 4000,
    hostMissingMs: partial?.hostMissingMs ?? 2500,
    hostNudgeCooldownMs: partial?.hostNudgeCooldownMs ?? 4000,
  };
}

export function isVoidPosition(args: {
  actual: Vec3;
  expected: Vec3;
  config: Pick<
    MobRecoveryConfig,
    "voidZDropUnits" | "voidAbsZBelow" | "voidMaxDriftUnits"
  >;
}): boolean {
  const { actual, expected, config } = args;
  if (
    config.voidAbsZBelow != null &&
    Number.isFinite(config.voidAbsZBelow) &&
    actual.z < config.voidAbsZBelow
  ) {
    return true;
  }
  const zDrop = expected.z - actual.z;
  if (zDrop >= config.voidZDropUnits) return true;
  const drift = dist3(actual, expected);
  if (drift >= config.voidMaxDriftUnits && zDrop >= config.voidZDropUnits * 0.5) {
    return true;
  }
  return false;
}

/** Nearest catalog anchor position to any player (same cell implied by caller). */
export function nearestAnchorPosToPlayers(
  anchors: Vec3[],
  players: Vec3[],
): Vec3 | null {
  if (!anchors.length) return null;
  if (!players.length) return anchors[0]!;
  let best: Vec3 | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  for (const a of anchors) {
    const d = minDistanceToPoints(a, players);
    if (d < bestD) {
      bestD = d;
      best = a;
    }
  }
  return best;
}

/**
 * Position for void recovery: prefer nearest anchor to players;
 * fall back to expected spawn; finally first player pos.
 */
export function pickVoidRecoveryPos(args: {
  expected: Vec3;
  players: Vec3[];
  anchors: Vec3[];
}): Vec3 {
  const near = nearestAnchorPosToPlayers(args.anchors, args.players);
  if (near) return { ...near };
  if (args.players[0]) {
    return {
      x: args.players[0].x + 120,
      y: args.players[0].y,
      z: args.players[0].z,
    };
  }
  return { ...args.expected };
}

/** Nudge near nearest player (keeps Z of preferred floor). */
export function pickHostNudgePos(args: {
  current: Vec3;
  players: Vec3[];
  floorZ?: number;
}): Vec3 {
  if (!args.players.length) return { ...args.current };
  let nearest = args.players[0]!;
  let best = dist3(args.current, nearest);
  for (const p of args.players) {
    const d = dist3(args.current, p);
    if (d < best) {
      best = d;
      nearest = p;
    }
  }
  const z =
    args.floorZ != null && Number.isFinite(args.floorZ)
      ? args.floorZ
      : nearest.z;
  // Offset so we don't stack inside the player.
  return { x: nearest.x + 150, y: nearest.y + 80, z };
}

export function anyPlayerNearby(
  mobPos: Vec3,
  players: Vec3[],
  maxDist: number,
): boolean {
  if (!players.length) return false;
  return minDistanceToPoints(mobPos, players) <= maxDist;
}
