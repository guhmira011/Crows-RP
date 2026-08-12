import type {
  DungeonMobPoolEntry,
  DungeonPreset,
  DungeonThemePreset,
} from "./catalogTypes";
import type { RandomSource } from "./rng";
import { pickWeighted } from "./rng";
import {
  themeSupportsDifficulty,
  validateThemePresetPools,
} from "./DungeonMobSelector";

export type DifficultyId = 1 | 2 | 3 | 4 | 5;

/** Default minimum valid anchors for a random dungeon CELL. */
export const DEFAULT_MIN_ANCHORS = 2;

/** Default warning threshold for large CELL spawns (does not block). */
export const DEFAULT_HIGH_MOB_COUNT_WARNING = 20;

export interface DifficultyDef {
  id: DifficultyId;
  name: string;
  weight: number;
  rankDistribution: Record<string, number>;
  /** Fraction of mobs that may receive tier=ELITE (metadata only). */
  eliteRatio: number;
  /**
   * @deprecated Quantity is always anchorCount. Kept optional for old configs.
   */
  mobCount?: number;
}

export interface RandomDungeonPreset extends DungeonThemePreset {
  /** @deprecated */
  requiredAnchors?: number;
  /** @deprecated — difficulty is rolled globally */
  difficulty?: DifficultyId;
  groups?: DungeonPreset["groups"];
}

export interface PresetSelectionResult {
  ok: true;
  preset: RandomDungeonPreset;
  difficulty: DifficultyId;
  selectionSeed?: number;
}

export interface PresetSelectionFailure {
  ok: false;
  reason: string;
}

export type PresetSelectionOutcome = PresetSelectionResult | PresetSelectionFailure;

export interface RandomPresetSelectorOptions {
  presets: RandomDungeonPreset[];
  difficulties: DifficultyDef[];
  random: RandomSource;
  selectionSeed?: number;
}

/**
 * Resolve authoritative minAnchors for a preset.
 */
export function resolveMinAnchors(preset: {
  minAnchors?: number;
  requiredAnchors?: number;
}): number {
  const explicit = Number(preset.minAnchors);
  if (Number.isFinite(explicit) && explicit > 0) {
    return Math.floor(explicit);
  }
  return DEFAULT_MIN_ANCHORS;
}

/**
 * Select theme + difficulty for a generation.
 *
 * Flow (fill-all era):
 *   valid CELL (anchorCount >= 2)
 *   → weighted difficulty roll (weights NOT renormalized by anchors)
 *   → themes that support that difficulty (maximumDifficulty + pools)
 *   → anti-repeat → weighted theme roll
 *
 * mobCount is always anchorCount (caller fills all anchors).
 */
export class RandomPresetSelector {
  constructor(private readonly options: RandomPresetSelectorOptions) {
    validateDifficulties(options.difficulties);
    validatePresets(options.presets);
  }

  select(anchorCount: number, lastPresetId?: string | null): PresetSelectionOutcome {
    const n = Math.floor(Number(anchorCount) || 0);
    if (n < DEFAULT_MIN_ANCHORS) {
      return {
        ok: false,
        reason: `no_eligible_presets:anchorCount<${DEFAULT_MIN_ANCHORS}`,
      };
    }

    const difficulties = this.options.difficulties.filter((d) => d.weight > 0);
    if (difficulties.length === 0) {
      return { ok: false, reason: "no_eligible_presets:difficulty" };
    }

    const difficulty = pickWeighted(difficulties, this.options.random);

    const enabled = this.options.presets.filter(
      (p) =>
        p.enabled !== false &&
        p.weight > 0 &&
        resolveMinAnchors(p) <= n &&
        themeSupportsDifficulty(p, difficulty),
    );

    if (enabled.length === 0) {
      return {
        ok: false,
        reason: `no_eligible_presets:difficulty_${difficulty.id}_no_theme`,
      };
    }

    let pool = enabled;
    if (lastPresetId && pool.length > 1) {
      const without = pool.filter((p) => p.id !== lastPresetId);
      if (without.length > 0) pool = without;
    }

    const preset = pickWeighted(pool, this.options.random);
    return {
      ok: true,
      preset,
      difficulty: difficulty.id,
      selectionSeed: this.options.selectionSeed,
    };
  }
}

export function getDungeonCapacity(anchorCount: number): number {
  return Math.max(0, Math.floor(Number(anchorCount) || 0));
}

/** Physical layout buckets — informational only; NOT difficulty bands. */
export type CapacityBand =
  | "INVALID"
  | "SMALL"
  | "MEDIUM"
  | "LARGE"
  | "HUGE"
  | "MASSIVE";

export function classifyCapacity(anchorCount: number): CapacityBand {
  const n = getDungeonCapacity(anchorCount);
  if (n <= 1) return "INVALID";
  if (n <= 5) return "SMALL";
  if (n <= 11) return "MEDIUM";
  if (n <= 19) return "LARGE";
  if (n <= 29) return "HUGE";
  return "MASSIVE";
}

export function isValidDungeonAnchorCount(anchorCount: number): boolean {
  return getDungeonCapacity(anchorCount) >= DEFAULT_MIN_ANCHORS;
}

export function validateDifficulties(list: DifficultyDef[]): void {
  if (!list.length) throw new Error("difficulties required");
  const ids = new Set<number>();
  for (const d of list) {
    if (![1, 2, 3, 4, 5].includes(d.id)) {
      throw new Error(`invalid difficulty id: ${d.id}`);
    }
    if (ids.has(d.id)) throw new Error(`duplicate difficulty id: ${d.id}`);
    ids.add(d.id);
    if (!(d.weight > 0)) throw new Error(`difficulty ${d.id}: weight must be > 0`);
    const dist = d.rankDistribution || {};
    const sum = Object.values(dist).reduce((s, v) => s + Number(v), 0);
    if (!(sum > 0)) {
      throw new Error(`difficulty ${d.id}: rankDistribution required`);
    }
    if (d.eliteRatio != null && !(d.eliteRatio >= 0 && d.eliteRatio <= 1)) {
      throw new Error(`difficulty ${d.id}: eliteRatio must be 0..1`);
    }
  }
}

export function validatePresets(list: RandomDungeonPreset[]): void {
  const ids = new Set<string>();
  for (const p of list) {
    if (!p.id) throw new Error("preset.id required");
    if (ids.has(p.id)) throw new Error(`duplicate preset id: ${p.id}`);
    ids.add(p.id);
    if (!(p.weight > 0)) throw new Error(`preset ${p.id}: weight must be > 0`);
    const minA = resolveMinAnchors(p);
    if (!(minA > 0)) {
      throw new Error(`preset ${p.id}: minAnchors must be > 0`);
    }
    if (!p.pools || !Object.keys(p.pools).length) {
      throw new Error(`preset ${p.id}: pools required`);
    }
    validateThemePresetPools(p);
  }
}

/** Normalize theme preset for registry / spawn. */
export function toSpawnPreset(p: RandomDungeonPreset): DungeonPreset {
  return {
    id: p.id,
    theme: p.theme,
    weight: p.weight,
    pools: p.pools,
    minAnchors: resolveMinAnchors(p),
    maximumDifficulty: p.maximumDifficulty,
    maxSameTemplateRatio: p.maxSameTemplateRatio,
    enabled: p.enabled,
    groups: p.groups,
  };
}

export function isThemePreset(
  p: DungeonPreset | RandomDungeonPreset,
): p is RandomDungeonPreset {
  return !!p.pools && Object.keys(p.pools).length > 0;
}

export function listPoolTemplateIds(
  pools: Record<string, DungeonMobPoolEntry[]>,
): string[] {
  const ids = new Set<string>();
  for (const entries of Object.values(pools)) {
    for (const e of entries || []) {
      if (e.templateId) ids.add(e.templateId);
    }
  }
  return [...ids];
}
