import { SeededRandom } from "../rng";
import { generateDungeonLoot } from "./LootGenerator";
import { distributeRewards } from "./RewardDistributor";
import type {
  DifficultyName,
  DungeonRewardContext,
  GeneratedDungeonReward,
  RewardConfigBundle,
} from "./types";

export class DungeonRewardService {
  constructor(private readonly config: RewardConfigBundle) {}

  getConfig(): RewardConfigBundle {
    return this.config;
  }

  /**
   * Generate a full dungeon reward for one (dungeonId, generation).
   * Pure — does not write inventories. Deterministic for a given seed.
   */
  generateRewards(context: DungeonRewardContext): GeneratedDungeonReward {
    const difficulty = context.difficulty;
    const diffCfg = this.config.difficulties[difficulty];
    if (!diffCfg) {
      throw new Error(`unknown difficulty: ${difficulty}`);
    }

    const lootPresetId =
      context.lootPresetId || this.config.defaultLootPresetId;
    const lootPreset = this.config.presets.get(lootPresetId);
    if (!lootPreset) {
      throw new Error(`unknown loot preset: ${lootPresetId}`);
    }

    const random = new SeededRandom(context.seed >>> 0);
    const rolled = generateDungeonLoot({
      difficultyConfig: diffCfg,
      catalog: this.config.catalog,
      lootPreset,
      random,
    });

    const containerRewards = distributeRewards({
      containerIds: context.containers.map((c) => c.containerId),
      itemRolls: rolled.itemRolls,
      gold: rolled.gold,
      goldBaseId: this.config.catalog.goldBaseId,
      random,
    });

    return {
      dungeonId: context.dungeonId,
      generation: context.generation,
      difficulty,
      rewardSeed: context.seed >>> 0,
      lootPresetId,
      itemRolls: rolled.itemRolls,
      gold: rolled.gold,
      containerRewards,
      rarities: rolled.rarities,
    };
  }
}

export function isDifficultyName(v: string): v is DifficultyName {
  return (
    v === "VERY_EASY" ||
    v === "EASY" ||
    v === "MEDIUM" ||
    v === "HARD" ||
    v === "VERY_HARD"
  );
}
