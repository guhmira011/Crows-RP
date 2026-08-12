import type { DungeonPreset, DungeonPresetGroup } from "./catalogTypes";
import type { RandomSource } from "./rng";
import { pickWeighted } from "./rng";

export type DifficultyId = 1 | 2 | 3 | 4 | 5;

export interface DifficultyDef {
  id: DifficultyId;
  name: string;
  mobCount: number;
  weight: number;
  rankDistribution: Record<string, number>;
  eliteCount: number;
}

export interface RandomDungeonPreset extends DungeonPreset {
  theme: string;
  difficulty: DifficultyId;
  weight: number;
  requiredAnchors: number;
  enabled?: boolean;
  composition?: DungeonPresetGroup[];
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
  /** Optional debug seed logged by caller. */
  selectionSeed?: number;
}

/**
 * Select exactly one preset for a dungeon generation.
 * Flow: eligible by anchors → eligible difficulties → weighted difficulty →
 * weighted preset → anti-repeat (if alternatives exist).
 */
export class RandomPresetSelector {
  constructor(private readonly options: RandomPresetSelectorOptions) {
    validateDifficulties(options.difficulties);
    validatePresets(options.presets);
  }

  select(anchorCount: number, lastPresetId?: string | null): PresetSelectionOutcome {
    const n = Math.floor(Number(anchorCount) || 0);
    if (n < 1) {
      return { ok: false, reason: "no_eligible_presets:anchorCount<1" };
    }

    const enabled = this.options.presets.filter(
      (p) => p.enabled !== false && p.weight > 0 && p.requiredAnchors > 0,
    );
    const byAnchors = enabled.filter((p) => p.requiredAnchors <= n);
    if (byAnchors.length === 0) {
      return { ok: false, reason: "no_eligible_presets" };
    }

    const eligibleDiffIds = new Set(byAnchors.map((p) => p.difficulty));
    const eligibleDifficulties = this.options.difficulties.filter(
      (d) => d.weight > 0 && eligibleDiffIds.has(d.id),
    );
    if (eligibleDifficulties.length === 0) {
      return { ok: false, reason: "no_eligible_presets:difficulty" };
    }

    const difficulty = pickWeighted(eligibleDifficulties, this.options.random);
    let pool = byAnchors.filter((p) => p.difficulty === difficulty.id);
    if (pool.length === 0) {
      // Should not happen after filter — fail closed.
      return { ok: false, reason: "no_eligible_presets:empty_pool" };
    }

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

export type CapacityBand = "TINY" | "SMALL" | "MEDIUM" | "LARGE" | "HUGE";

export function classifyCapacity(anchorCount: number): CapacityBand {
  const n = getDungeonCapacity(anchorCount);
  if (n <= 3) return "TINY";
  if (n <= 6) return "SMALL";
  if (n <= 9) return "MEDIUM";
  if (n <= 12) return "LARGE";
  return "HUGE";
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
    if (!(d.mobCount > 0)) throw new Error(`difficulty ${d.id}: mobCount must be > 0`);
  }
}

export function validatePresets(list: RandomDungeonPreset[]): void {
  const ids = new Set<string>();
  for (const p of list) {
    if (!p.id) throw new Error("preset.id required");
    if (ids.has(p.id)) throw new Error(`duplicate preset id: ${p.id}`);
    ids.add(p.id);
    if (![1, 2, 3, 4, 5].includes(p.difficulty)) {
      throw new Error(`preset ${p.id}: invalid difficulty`);
    }
    if (!(p.weight > 0)) throw new Error(`preset ${p.id}: weight must be > 0`);
    if (!(p.requiredAnchors > 0)) {
      throw new Error(`preset ${p.id}: requiredAnchors must be > 0`);
    }
    const groups = p.groups?.length ? p.groups : p.composition;
    if (!groups?.length) throw new Error(`preset ${p.id}: groups required`);
    const total = groups.reduce((s, g) => s + Number(g.count), 0);
    if (total !== p.requiredAnchors) {
      throw new Error(
        `preset ${p.id}: composition count ${total} != requiredAnchors ${p.requiredAnchors}`,
      );
    }
  }
}

/** Normalize RandomDungeonPreset → DungeonPreset groups used by spawn. */
export function toSpawnPreset(p: RandomDungeonPreset): DungeonPreset {
  const groups = (p.groups?.length ? p.groups : p.composition) || [];
  return {
    id: p.id,
    groups: groups.map((g) => ({
      templateId: g.templateId,
      count: Number(g.count),
      tier: g.tier,
    })),
  };
}
