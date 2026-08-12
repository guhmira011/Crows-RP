import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import {
  loadDifficultyRewardsFile,
  loadLootCatalogFile,
  loadLootPresetsFile,
  loadRewardConfigBundle,
  validateDifficultyRewardConfig,
  validateLootItem,
  defaultRewardsDir,
} from "../src/rewards/rewardConfigLoader";

const PKG_ROOT = path.join(__dirname, "..", "..");
const REWARDS_DIR = defaultRewardsDir(PKG_ROOT);

describe("reward config validation", () => {
  it("1. accepts valid rarity weights from shipped config", () => {
    const diffs = loadDifficultyRewardsFile(
      path.join(REWARDS_DIR, "difficulty-rewards.json"),
    );
    assert.ok(diffs.MEDIUM.rarityWeights.COMMON > 0);
    assert.equal(diffs.MEDIUM.rarityWeights.RELIC, 0);
  });

  it("2. rejects invalid rarity", () => {
    assert.throws(
      () =>
        validateDifficultyRewardConfig("EASY", {
          rarityWeights: { COMMON: 1, ULTRA: 1 },
          itemRolls: { min: 1, max: 2 },
          gold: { min: 1, max: 2 },
        }),
      /invalid rarity/,
    );
  });

  it("3. rejects negative weight", () => {
    assert.throws(
      () =>
        validateDifficultyRewardConfig("EASY", {
          rarityWeights: { COMMON: -1 },
          itemRolls: { min: 1, max: 2 },
          gold: { min: 1, max: 2 },
        }),
      /weight/,
    );
  });

  it("4. empty catalog loads but has zero items", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crows-loot-"));
    fs.writeFileSync(
      path.join(dir, "empty-catalog.json"),
      JSON.stringify({ goldBaseFormDesc: "f:Skyrim.esm", items: [] }),
    );
    const catalog = loadLootCatalogFile(path.join(dir, "empty-catalog.json"));
    assert.equal(catalog.items.length, 0);
    assert.equal(catalog.goldBaseId, 0xf);
  });

  it("5. rejects invalid baseFormDesc", () => {
    assert.throws(
      () =>
        validateLootItem(
          {
            id: "x",
            baseFormDesc: "not-a-form",
            rarity: "COMMON",
            category: "MATERIAL",
            weight: 1,
          },
          "t",
        ),
      /invalid baseFormDesc/,
    );
  });

  it("6. rejects minCount > maxCount", () => {
    assert.throws(
      () =>
        validateLootItem(
          {
            id: "x",
            baseFormDesc: "a:Skyrim.esm",
            rarity: "COMMON",
            category: "MISC",
            weight: 1,
            minCount: 5,
            maxCount: 2,
          },
          "t",
        ),
      /minCount/,
    );
  });

  it("7. accepts valid rarityCaps", () => {
    const cfg = validateDifficultyRewardConfig("HARD", {
      rarityWeights: { COMMON: 1, RELIC: 1 },
      itemRolls: { min: 1, max: 2 },
      gold: { min: 1, max: 2 },
      rarityCaps: { RELIC: 1, LEGENDARY: 1 },
    });
    assert.equal(cfg.rarityCaps.RELIC, 1);
  });

  it("8. shipped difficulty config is valid", () => {
    const bundle = loadRewardConfigBundle(REWARDS_DIR);
    assert.ok(bundle.presets.has("dungeon_general"));
    assert.ok(bundle.catalog.items.length > 0);
    loadLootPresetsFile(path.join(REWARDS_DIR, "loot-presets.json"));
  });
});
