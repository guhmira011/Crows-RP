import type { RandomSource } from "./rng";
import { pickWeighted } from "./rng";
import type { DifficultyDef } from "./RandomPresetSelector";
import type {
  DungeonMobPoolEntry,
  DungeonThemePreset,
  ExpandedDungeonMob,
} from "./catalogTypes";

export interface SelectMobsArgs {
  preset: DungeonThemePreset;
  difficulty: DifficultyDef;
  anchorCount: number;
  random: RandomSource;
}

function poolEntries(
  preset: DungeonThemePreset,
  rank: number,
): DungeonMobPoolEntry[] {
  const key = String(rank);
  const list = preset.pools[key] || [];
  return list.filter((e) => e.weight > 0 && e.templateId);
}

/** Ranks that have at least one weighted entry in the theme. */
export function availableRanks(preset: DungeonThemePreset): number[] {
  const ranks: number[] = [];
  for (const key of Object.keys(preset.pools || {})) {
    const r = Number(key);
    if (!Number.isFinite(r) || r < 1) continue;
    if (poolEntries(preset, r).length > 0) ranks.push(r);
  }
  return ranks.sort((a, b) => a - b);
}

/**
 * Theme can run at difficulty if it has pool coverage for at least one
 * rank in the difficulty distribution (with fallback to any available rank).
 */
export function themeSupportsDifficulty(
  preset: DungeonThemePreset,
  difficulty: DifficultyDef,
): boolean {
  const maxDiff = preset.maximumDifficulty ?? 5;
  if (difficulty.id > maxDiff) return false;
  return availableRanks(preset).length > 0;
}

function hasUncappedEntry(preset: DungeonThemePreset): boolean {
  for (const rank of availableRanks(preset)) {
    for (const e of poolEntries(preset, rank)) {
      if (e.maxPerRun == null || !(e.maxPerRun >= 0)) return true;
      if (e.maxPerRun > 0 && e.maxPerRun >= 999) return true;
    }
  }
  // Also OK if sum of caps can cover reasonable runs — require at least one uncapped.
  return false;
}

export function validateThemePresetPools(preset: DungeonThemePreset): void {
  if (!preset.id) throw new Error("preset.id required");
  const ranks = availableRanks(preset);
  if (!ranks.length) {
    throw new Error(`preset ${preset.id}: pools must have at least one entry`);
  }
  if (!hasUncappedEntry(preset)) {
    throw new Error(
      `preset ${preset.id}: at least one pool entry must omit maxPerRun (fallback)`,
    );
  }
  for (const rank of ranks) {
    for (const e of poolEntries(preset, rank)) {
      if (!(e.weight > 0)) {
        throw new Error(
          `preset ${preset.id}: rank ${rank} entry ${e.templateId} weight must be > 0`,
        );
      }
      if (e.maxPerRun != null && (!(e.maxPerRun >= 1) || !Number.isInteger(e.maxPerRun))) {
        throw new Error(
          `preset ${preset.id}: maxPerRun must be integer >= 1 when set`,
        );
      }
    }
  }
}

function pickRank(
  preset: DungeonThemePreset,
  difficulty: DifficultyDef,
  random: RandomSource,
): number {
  const avail = new Set(availableRanks(preset));
  const weighted = Object.entries(difficulty.rankDistribution || {})
    .map(([k, v]) => ({ rank: Number(k), weight: Number(v) }))
    .filter((x) => x.weight > 0 && avail.has(x.rank));

  if (weighted.length > 0) {
    return pickWeighted(weighted, random).rank;
  }
  // Fallback: closest available ranks equally.
  const ranks = availableRanks(preset);
  if (!ranks.length) throw new Error(`preset ${preset.id}: empty pools`);
  return ranks[Math.floor(random.next() * ranks.length)]!;
}

function eligibleEntries(
  entries: DungeonMobPoolEntry[],
  counts: Map<string, number>,
  anchorCount: number,
  maxSameTemplateRatio: number | undefined,
): DungeonMobPoolEntry[] {
  const maxSame =
    maxSameTemplateRatio != null && maxSameTemplateRatio > 0
      ? Math.max(1, Math.floor(anchorCount * maxSameTemplateRatio))
      : Number.POSITIVE_INFINITY;

  return entries.filter((e) => {
    const used = counts.get(e.templateId) || 0;
    if (e.maxPerRun != null && used >= e.maxPerRun) return false;
    if (used >= maxSame) return false;
    return true;
  });
}

/**
 * Build exactly `anchorCount` mobs from theme pools + difficulty rank distribution.
 */
export function selectMobsForAnchors(args: SelectMobsArgs): ExpandedDungeonMob[] {
  const n = Math.max(0, Math.floor(Number(args.anchorCount) || 0));
  const counts = new Map<string, number>();
  const out: ExpandedDungeonMob[] = [];
  const eliteRatio = Math.max(0, Number(args.difficulty.eliteRatio || 0));

  for (let i = 0; i < n; i++) {
    const rank = pickRank(args.preset, args.difficulty, args.random);
    let entries = eligibleEntries(
      poolEntries(args.preset, rank),
      counts,
      n,
      args.preset.maxSameTemplateRatio,
    );

    if (!entries.length) {
      // Relax rank: try all ranks with eligible entries.
      for (const r of availableRanks(args.preset)) {
        entries = eligibleEntries(
          poolEntries(args.preset, r),
          counts,
          n,
          args.preset.maxSameTemplateRatio,
        );
        if (entries.length) break;
      }
    }

    if (!entries.length) {
      // Last resort: ignore maxSameTemplateRatio but still honor maxPerRun.
      for (const r of availableRanks(args.preset)) {
        entries = poolEntries(args.preset, r).filter((e) => {
          const used = counts.get(e.templateId) || 0;
          return e.maxPerRun == null || used < e.maxPerRun;
        });
        if (entries.length) break;
      }
    }

    if (!entries.length) {
      throw new Error(
        `preset ${args.preset.id}: no eligible pool entries for anchor ${i}`,
      );
    }

    const picked = pickWeighted(entries, args.random);
    counts.set(picked.templateId, (counts.get(picked.templateId) || 0) + 1);

    let tier: "NORMAL" | "ELITE" | "BOSS" | undefined;
    if (eliteRatio > 0 && args.random.next() < eliteRatio) {
      tier = "ELITE";
    }

    out.push({
      templateId: picked.templateId,
      rank,
      tier,
    });
  }

  return out;
}

export function countByTemplate(
  mobs: ExpandedDungeonMob[],
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of mobs) {
    out[m.templateId] = (out[m.templateId] || 0) + 1;
  }
  return out;
}

export function countByRank(mobs: ExpandedDungeonMob[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of mobs) {
    if (m.rank == null) continue;
    const k = String(m.rank);
    out[k] = (out[k] || 0) + 1;
  }
  return out;
}
