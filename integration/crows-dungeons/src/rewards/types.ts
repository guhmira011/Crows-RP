/** Crows-RP dungeon reward types (economic rarity — not Skyrim material tiers). */

export type LootRarity =
  | "COMMON"
  | "UNCOMMON"
  | "RARE"
  | "EPIC"
  | "LEGENDARY"
  | "RELIC";

export type LootCategory =
  | "GOLD"
  | "CONSUMABLE"
  | "MATERIAL"
  | "WEAPON"
  | "ARMOR"
  | "ALCHEMY"
  | "MAGIC"
  | "TREASURE"
  | "MISC";

export type DifficultyName =
  | "VERY_EASY"
  | "EASY"
  | "MEDIUM"
  | "HARD"
  | "VERY_HARD";

export const LOOT_RARITIES: readonly LootRarity[] = [
  "COMMON",
  "UNCOMMON",
  "RARE",
  "EPIC",
  "LEGENDARY",
  "RELIC",
] as const;

/** Downgrade order when cap hit or pool empty. */
export const RARITY_DOWNGRADE: readonly LootRarity[] = [
  "RELIC",
  "LEGENDARY",
  "EPIC",
  "RARE",
  "UNCOMMON",
  "COMMON",
] as const;

export const DIFFICULTY_NAMES: readonly DifficultyName[] = [
  "VERY_EASY",
  "EASY",
  "MEDIUM",
  "HARD",
  "VERY_HARD",
] as const;

export const DIFFICULTY_ID_TO_NAME: Record<1 | 2 | 3 | 4 | 5, DifficultyName> = {
  1: "VERY_EASY",
  2: "EASY",
  3: "MEDIUM",
  4: "HARD",
  5: "VERY_HARD",
};

export interface IntRange {
  min: number;
  max: number;
}

export interface DifficultyRewardConfig {
  rarityWeights: Record<LootRarity, number>;
  itemRolls: IntRange;
  gold: IntRange;
  rarityCaps: Partial<Record<LootRarity, number>>;
}

export interface DungeonLootItem {
  id: string;
  baseFormDesc: string;
  /** Resolved numeric baseId for SkyMP inventory. */
  baseId: number;
  rarity: LootRarity;
  category: LootCategory;
  weight: number;
  minCount: number;
  maxCount: number;
  enabled: boolean;
}

export interface DungeonLootPreset {
  id: string;
  categories: Partial<Record<LootCategory, number>>;
}

export interface LootCatalogFile {
  goldBaseFormDesc: string;
  goldBaseId: number;
  items: DungeonLootItem[];
}

export interface RewardConfigBundle {
  difficulties: Record<DifficultyName, DifficultyRewardConfig>;
  catalog: LootCatalogFile;
  presets: Map<string, DungeonLootPreset>;
  defaultLootPresetId: string;
}

export interface DungeonRewardContainer {
  containerId: number;
  kind: "stash" | "cell";
}

export interface DungeonRewardContext {
  dungeonId: string;
  generation: number;
  presetId: string;
  difficulty: DifficultyName;
  containers: DungeonRewardContainer[];
  seed: number;
  /** Optional loot preset id; defaults to dungeon_general. */
  lootPresetId?: string;
}

export interface GeneratedLootItem {
  itemId: string;
  baseFormDesc: string;
  baseId: number;
  rarity: LootRarity;
  category: LootCategory;
  count: number;
}

export interface InventoryEntry {
  baseId: number;
  count: number;
}

export interface ContainerRewardWrite {
  containerId: number;
  entries: InventoryEntry[];
}

export interface GeneratedDungeonReward {
  dungeonId: string;
  generation: number;
  difficulty: DifficultyName;
  rewardSeed: number;
  lootPresetId: string;
  itemRolls: GeneratedLootItem[];
  gold: number;
  containerRewards: ContainerRewardWrite[];
  rarities: Record<LootRarity, number>;
}
