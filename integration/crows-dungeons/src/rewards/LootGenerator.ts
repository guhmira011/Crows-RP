import type { RandomSource } from "../rng";
import { pickWeighted } from "../rng";
import { emptyRarityCounts, pickWeightedRarity } from "./RaritySelector";
import type {
  DifficultyRewardConfig,
  DungeonLootItem,
  DungeonLootPreset,
  GeneratedLootItem,
  LootCatalogFile,
  LootCategory,
  LootRarity,
} from "./types";
import { RARITY_DOWNGRADE } from "./types";

function rollIntInclusive(min: number, max: number, random: RandomSource): number {
  const a = Math.floor(min);
  const b = Math.floor(max);
  if (b <= a) return a;
  return a + Math.floor(random.next() * (b - a + 1));
}

function itemsFor(
  catalog: LootCatalogFile,
  rarity: LootRarity,
  category?: LootCategory,
): DungeonLootItem[] {
  return catalog.items.filter(
    (i) =>
      i.enabled &&
      i.weight > 0 &&
      i.rarity === rarity &&
      (category == null || i.category === category),
  );
}

function pickCategory(
  preset: DungeonLootPreset,
  rarity: LootRarity,
  catalog: LootCatalogFile,
  random: RandomSource,
): LootCategory | null {
  const entries = Object.entries(preset.categories || {})
    .filter(([, w]) => (w ?? 0) > 0)
    .map(([cat, weight]) => ({
      category: cat as LootCategory,
      weight: Number(weight),
    }))
    .filter((e) => itemsFor(catalog, rarity, e.category).length > 0);

  if (entries.length > 0) {
    return pickWeighted(entries, random).category;
  }

  const any = new Set(
    catalog.items
      .filter((i) => i.enabled && i.weight > 0 && i.rarity === rarity)
      .map((i) => i.category),
  );
  if (any.size === 0) return null;
  const list = [...any].map((category) => ({ category, weight: 1 }));
  return pickWeighted(list, random).category;
}

function isCapOpen(
  rarity: LootRarity,
  counts: Record<LootRarity, number>,
  caps: Partial<Record<LootRarity, number>>,
): boolean {
  const cap = caps[rarity];
  if (cap == null) return true;
  return (counts[rarity] ?? 0) < cap;
}

/**
 * Roll one loot item: rarity → category → item → count.
 * Downgrades when cap is hit or the rarity pool is empty.
 */
export function resolveLootItem(
  catalog: LootCatalogFile,
  preset: DungeonLootPreset,
  startRarity: LootRarity,
  counts: Record<LootRarity, number>,
  caps: Partial<Record<LootRarity, number>>,
  random: RandomSource,
): GeneratedLootItem | null {
  const start = RARITY_DOWNGRADE.indexOf(startRarity);
  const order =
    start >= 0 ? RARITY_DOWNGRADE.slice(start) : [...RARITY_DOWNGRADE].reverse();

  for (const rarity of order) {
    if (!isCapOpen(rarity, counts, caps)) continue;

    const category = pickCategory(preset, rarity, catalog, random);
    let pool =
      category != null
        ? itemsFor(catalog, rarity, category)
        : itemsFor(catalog, rarity);

    if (!pool.length) {
      pool = itemsFor(catalog, rarity);
    }
    if (!pool.length) continue;

    const item = pickWeighted(pool, random);
    const count = rollIntInclusive(item.minCount, item.maxCount, random);
    return {
      itemId: item.id,
      baseFormDesc: item.baseFormDesc,
      baseId: item.baseId,
      rarity: item.rarity,
      category: item.category,
      count,
    };
  }
  return null;
}

export interface LootGeneratorResult {
  itemRolls: GeneratedLootItem[];
  gold: number;
  rarities: Record<LootRarity, number>;
}

export function generateDungeonLoot(opts: {
  difficultyConfig: DifficultyRewardConfig;
  catalog: LootCatalogFile;
  lootPreset: DungeonLootPreset;
  random: RandomSource;
}): LootGeneratorResult {
  const { difficultyConfig, catalog, lootPreset, random } = opts;
  const rarities = emptyRarityCounts();
  const itemRolls: GeneratedLootItem[] = [];

  const rollCount = rollIntInclusive(
    difficultyConfig.itemRolls.min,
    difficultyConfig.itemRolls.max,
    random,
  );

  for (let i = 0; i < rollCount; i++) {
    const rolled = pickWeightedRarity(difficultyConfig.rarityWeights, random);
    const item = resolveLootItem(
      catalog,
      lootPreset,
      rolled,
      rarities,
      difficultyConfig.rarityCaps,
      random,
    );
    if (!item) continue;
    rarities[item.rarity] = (rarities[item.rarity] ?? 0) + 1;
    itemRolls.push(item);
  }

  const gold = rollIntInclusive(
    difficultyConfig.gold.min,
    difficultyConfig.gold.max,
    random,
  );

  return { itemRolls, gold, rarities };
}
