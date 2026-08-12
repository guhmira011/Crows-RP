import type { RandomSource } from "../rng";
import type { DifficultyRewardConfig, LootRarity } from "./types";
import { LOOT_RARITIES, RARITY_DOWNGRADE } from "./types";

export function pickWeightedRarity(
  weights: Record<LootRarity, number>,
  random: RandomSource,
): LootRarity {
  const enabled = LOOT_RARITIES.filter((r) => (weights[r] ?? 0) > 0);
  if (!enabled.length) {
    return "COMMON";
  }
  const total = enabled.reduce((s, r) => s + weights[r], 0);
  let roll = random.next() * total;
  for (const r of enabled) {
    roll -= weights[r];
    if (roll <= 0) return r;
  }
  return enabled[enabled.length - 1]!;
}

/**
 * Apply rarity caps with controlled downgrade (never discard the roll).
 * Returns null only if even COMMON is somehow blocked (should not happen).
 */
export function applyRarityCap(
  rolled: LootRarity,
  counts: Record<LootRarity, number>,
  caps: Partial<Record<LootRarity, number>>,
): LootRarity | null {
  const start = RARITY_DOWNGRADE.indexOf(rolled);
  const order =
    start >= 0 ? RARITY_DOWNGRADE.slice(start) : [...RARITY_DOWNGRADE].reverse();

  for (const rarity of order) {
    const cap = caps[rarity];
    if (cap == null) {
      return rarity;
    }
    if ((counts[rarity] ?? 0) < cap) {
      return rarity;
    }
  }
  return null;
}

export function emptyRarityCounts(): Record<LootRarity, number> {
  return {
    COMMON: 0,
    UNCOMMON: 0,
    RARE: 0,
    EPIC: 0,
    LEGENDARY: 0,
    RELIC: 0,
  };
}

export function selectRarityForDifficulty(
  config: DifficultyRewardConfig,
  counts: Record<LootRarity, number>,
  random: RandomSource,
): LootRarity {
  const rolled = pickWeightedRarity(config.rarityWeights, random);
  const capped = applyRarityCap(rolled, counts, config.rarityCaps);
  return capped ?? "COMMON";
}
