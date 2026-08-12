import * as fs from "node:fs";
import * as path from "node:path";
import { canonicalLootFormDesc, isValidLootBaseFormDesc, parseLootBaseId } from "./formId";
import type {
  DifficultyName,
  DifficultyRewardConfig,
  DungeonLootItem,
  DungeonLootPreset,
  IntRange,
  LootCatalogFile,
  LootCategory,
  LootRarity,
  RewardConfigBundle,
} from "./types";
import {
  DIFFICULTY_NAMES,
  LOOT_RARITIES,
} from "./types";

const LOOT_CATEGORIES: readonly LootCategory[] = [
  "GOLD",
  "CONSUMABLE",
  "MATERIAL",
  "WEAPON",
  "ARMOR",
  "ALCHEMY",
  "MAGIC",
  "TREASURE",
  "MISC",
];

export function defaultRewardsDir(configRoot?: string): string {
  // dist/src/rewards → ../../../ = package root; src/rewards same depth under tsc outDir.
  const root = configRoot || path.join(__dirname, "..", "..", "..");
  return path.join(root, "config", "rewards");
}

function asRange(raw: unknown, ctx: string): IntRange {
  if (!raw || typeof raw !== "object") {
    throw new Error(`${ctx}: range object required`);
  }
  const o = raw as { min?: unknown; max?: unknown };
  const min = Number(o.min);
  const max = Number(o.max);
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    throw new Error(`${ctx}: min/max must be finite numbers`);
  }
  if (min < 0 || max < 0) {
    throw new Error(`${ctx}: min/max must be >= 0`);
  }
  if (max < min) {
    throw new Error(`${ctx}: max < min`);
  }
  return { min, max };
}

function emptyRarityWeights(): Record<LootRarity, number> {
  return {
    COMMON: 0,
    UNCOMMON: 0,
    RARE: 0,
    EPIC: 0,
    LEGENDARY: 0,
    RELIC: 0,
  };
}

export function validateDifficultyRewardConfig(
  name: string,
  raw: unknown,
): DifficultyRewardConfig {
  if (!raw || typeof raw !== "object") {
    throw new Error(`difficulty ${name}: object required`);
  }
  const o = raw as Record<string, unknown>;
  const weightsRaw = o.rarityWeights;
  if (!weightsRaw || typeof weightsRaw !== "object") {
    throw new Error(`difficulty ${name}: rarityWeights required`);
  }
  const rarityWeights = emptyRarityWeights();
  let sum = 0;
  for (const [k, v] of Object.entries(weightsRaw as Record<string, unknown>)) {
    if (!(LOOT_RARITIES as readonly string[]).includes(k)) {
      throw new Error(`difficulty ${name}: invalid rarity ${k}`);
    }
    const w = Number(v);
    if (!Number.isFinite(w) || w < 0) {
      throw new Error(`difficulty ${name}: weight for ${k} must be >= 0`);
    }
    rarityWeights[k as LootRarity] = w;
    sum += w;
  }
  if (sum <= 0) {
    throw new Error(`difficulty ${name}: rarityWeights sum must be > 0`);
  }

  const rarityCaps: Partial<Record<LootRarity, number>> = {};
  if (o.rarityCaps != null) {
    if (typeof o.rarityCaps !== "object") {
      throw new Error(`difficulty ${name}: rarityCaps must be object`);
    }
    for (const [k, v] of Object.entries(o.rarityCaps as Record<string, unknown>)) {
      if (!(LOOT_RARITIES as readonly string[]).includes(k)) {
        throw new Error(`difficulty ${name}: invalid rarityCap ${k}`);
      }
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) {
        throw new Error(`difficulty ${name}: rarityCap ${k} must be integer >= 0`);
      }
      rarityCaps[k as LootRarity] = n;
    }
  }

  return {
    rarityWeights,
    itemRolls: asRange(o.itemRolls, `difficulty ${name}.itemRolls`),
    gold: asRange(o.gold, `difficulty ${name}.gold`),
    rarityCaps,
  };
}

export function loadDifficultyRewardsFile(
  filePath: string,
): Record<DifficultyName, DifficultyRewardConfig> {
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  if (!raw || typeof raw !== "object") {
    throw new Error("difficulty-rewards.json: root object required");
  }
  const out = {} as Record<DifficultyName, DifficultyRewardConfig>;
  for (const name of DIFFICULTY_NAMES) {
    if (!(name in raw)) {
      throw new Error(`difficulty-rewards.json: missing ${name}`);
    }
    out[name] = validateDifficultyRewardConfig(name, (raw as Record<string, unknown>)[name]);
  }
  return out;
}

export function validateLootItem(raw: unknown, ctx: string): DungeonLootItem {
  if (!raw || typeof raw !== "object") {
    throw new Error(`${ctx}: object required`);
  }
  const o = raw as Record<string, unknown>;
  const id = String(o.id || "").trim();
  if (!id) throw new Error(`${ctx}: id required`);

  const baseFormDesc = canonicalLootFormDesc(String(o.baseFormDesc || ""));
  if (!isValidLootBaseFormDesc(baseFormDesc)) {
    throw new Error(`${ctx}: invalid baseFormDesc`);
  }
  const baseId = parseLootBaseId(baseFormDesc);
  if (baseId <= 0) {
    throw new Error(`${ctx}: could not resolve baseId from baseFormDesc`);
  }

  const rarity = String(o.rarity || "").trim() as LootRarity;
  if (!(LOOT_RARITIES as readonly string[]).includes(rarity)) {
    throw new Error(`${ctx}: invalid rarity ${rarity}`);
  }

  const category = String(o.category || "").trim() as LootCategory;
  if (!(LOOT_CATEGORIES as readonly string[]).includes(category)) {
    throw new Error(`${ctx}: invalid category ${category}`);
  }

  const weight = Number(o.weight);
  if (!Number.isFinite(weight) || weight < 0) {
    throw new Error(`${ctx}: weight must be >= 0`);
  }

  const minCount =
    o.minCount == null ? 1 : Math.floor(Number(o.minCount));
  const maxCount =
    o.maxCount == null ? minCount : Math.floor(Number(o.maxCount));
  if (!Number.isFinite(minCount) || !Number.isFinite(maxCount)) {
    throw new Error(`${ctx}: minCount/maxCount invalid`);
  }
  if (minCount < 1 || maxCount < minCount) {
    throw new Error(`${ctx}: minCount/maxCount invalid (minCount > maxCount or < 1)`);
  }

  return {
    id,
    baseFormDesc,
    baseId,
    rarity,
    category,
    weight,
    minCount,
    maxCount,
    enabled: o.enabled !== false,
  };
}

export function loadLootCatalogFile(filePath: string): LootCatalogFile {
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  if (!raw || typeof raw !== "object") {
    throw new Error("loot-catalog.json: root object required");
  }
  const goldDesc = canonicalLootFormDesc(
    String((raw as { goldBaseFormDesc?: string }).goldBaseFormDesc || "f:Skyrim.esm"),
  );
  if (!isValidLootBaseFormDesc(goldDesc)) {
    throw new Error("loot-catalog.json: invalid goldBaseFormDesc");
  }
  const goldBaseId = parseLootBaseId(goldDesc);
  if (goldBaseId <= 0) {
    throw new Error("loot-catalog.json: gold baseId unresolved");
  }

  const itemsRaw = Array.isArray((raw as { items?: unknown }).items)
    ? ((raw as { items: unknown[] }).items)
    : [];
  const items: DungeonLootItem[] = [];
  const ids = new Set<string>();
  for (let i = 0; i < itemsRaw.length; i++) {
    const item = validateLootItem(itemsRaw[i], `loot-catalog.items[${i}]`);
    if (ids.has(item.id)) {
      throw new Error(`loot-catalog: duplicate item id ${item.id}`);
    }
    ids.add(item.id);
    items.push(item);
  }

  return {
    goldBaseFormDesc: goldDesc,
    goldBaseId,
    items,
  };
}

export function validateLootPreset(raw: unknown, ctx: string): DungeonLootPreset {
  if (!raw || typeof raw !== "object") {
    throw new Error(`${ctx}: object required`);
  }
  const o = raw as Record<string, unknown>;
  const id = String(o.id || "").trim();
  if (!id) throw new Error(`${ctx}: id required`);
  const categories: Partial<Record<LootCategory, number>> = {};
  const cats = o.categories;
  if (cats != null) {
    if (typeof cats !== "object") {
      throw new Error(`${ctx}: categories must be object`);
    }
    let sum = 0;
    for (const [k, v] of Object.entries(cats as Record<string, unknown>)) {
      if (!(LOOT_CATEGORIES as readonly string[]).includes(k)) {
        throw new Error(`${ctx}: invalid category ${k}`);
      }
      const w = Number(v);
      if (!Number.isFinite(w) || w < 0) {
        throw new Error(`${ctx}: category weight ${k} must be >= 0`);
      }
      categories[k as LootCategory] = w;
      sum += w;
    }
    if (sum <= 0) {
      throw new Error(`${ctx}: categories sum must be > 0`);
    }
  }
  return { id, categories };
}

export function loadLootPresetsFile(filePath: string): Map<string, DungeonLootPreset> {
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  const list = Array.isArray(raw?.presets)
    ? raw.presets
    : Array.isArray(raw)
      ? raw
      : [];
  const map = new Map<string, DungeonLootPreset>();
  for (let i = 0; i < list.length; i++) {
    const p = validateLootPreset(list[i], `loot-presets[${i}]`);
    if (map.has(p.id)) {
      throw new Error(`loot-presets: duplicate id ${p.id}`);
    }
    map.set(p.id, p);
  }
  return map;
}

export function loadRewardConfigBundle(rewardsDir: string): RewardConfigBundle {
  const difficulties = loadDifficultyRewardsFile(
    path.join(rewardsDir, "difficulty-rewards.json"),
  );
  const catalog = loadLootCatalogFile(path.join(rewardsDir, "loot-catalog.json"));
  const presets = loadLootPresetsFile(path.join(rewardsDir, "loot-presets.json"));
  if (!presets.has("dungeon_general")) {
    throw new Error("loot-presets: dungeon_general required");
  }
  return {
    difficulties,
    catalog,
    presets,
    defaultLootPresetId: "dungeon_general",
  };
}

export function tryLoadRewardConfigBundle(
  rewardsDir: string,
): { ok: true; bundle: RewardConfigBundle } | { ok: false; error: string } {
  try {
    if (!fs.existsSync(rewardsDir)) {
      return { ok: false, error: `rewards dir missing: ${rewardsDir}` };
    }
    return { ok: true, bundle: loadRewardConfigBundle(rewardsDir) };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}
