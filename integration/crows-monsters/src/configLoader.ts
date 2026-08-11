import * as fs from "node:fs";
import * as path from "node:path";
import type { LootTableEntry, MonsterTemplate, ZoneConfig, ZoneLootConfig } from "./types";
import { parseFormId } from "./util/helpers";
import { validateLootConfig } from "./LootTable";

export function loadZoneConfig(filePath: string): ZoneConfig {
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as ZoneConfig & {
    loot?: {
      countMin: number;
      countMax: number;
      tableFile?: string;
      entries?: Array<{
        baseFormId: string | number;
        weight: number;
        countMin: number;
        countMax: number;
        label?: string;
      }>;
    };
  };

  if (raw.loot) {
    raw.loot = resolveLootConfig(raw.loot, filePath);
  }

  validateZoneConfig(raw, filePath);
  return raw;
}

function resolveLootConfig(
  loot: {
    countMin: number;
    countMax: number;
    tableFile?: string;
    entries?: Array<{
      baseFormId: string | number;
      weight: number;
      countMin: number;
      countMax: number;
      label?: string;
    }>;
  },
  zonePath: string,
): ZoneLootConfig {
  let entriesRaw = loot.entries;
  if ((!entriesRaw || entriesRaw.length === 0) && loot.tableFile) {
    const tablePath = path.isAbsolute(loot.tableFile)
      ? loot.tableFile
      : path.resolve(path.dirname(zonePath), loot.tableFile);
    const table = JSON.parse(fs.readFileSync(tablePath, "utf8")) as {
      countMin?: number;
      countMax?: number;
      entries: typeof entriesRaw;
    };
    entriesRaw = table.entries;
    if (loot.countMin == null && table.countMin != null) loot.countMin = table.countMin;
    if (loot.countMax == null && table.countMax != null) loot.countMax = table.countMax;
  }
  if (!entriesRaw || entriesRaw.length === 0) {
    throw new Error(`Zone loot sem entries: ${zonePath}`);
  }
  const entries: LootTableEntry[] = entriesRaw.map((e) => ({
    baseFormId: parseFormId(e.baseFormId),
    weight: e.weight,
    countMin: e.countMin,
    countMax: e.countMax,
    label: e.label,
  }));
  const resolved: ZoneLootConfig = {
    countMin: loot.countMin,
    countMax: loot.countMax,
    entries,
  };
  validateLootConfig(resolved, zonePath);
  return resolved;
}

export function loadMonsterTemplates(filePath: string): MonsterTemplate[] {
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as {
    templates: Array<{
      templateId: string;
      displayName: string;
      baseFormId: string | number;
      baseFormDesc: string;
      baseXp?: number;
      xpPerLevel?: number;
    }>;
  };
  if (!Array.isArray(raw.templates) || raw.templates.length === 0) {
    throw new Error(`No templates in ${filePath}`);
  }
  return raw.templates.map((t) => ({
    templateId: t.templateId,
    displayName: t.displayName,
    baseFormId: parseFormId(t.baseFormId),
    baseFormDesc: t.baseFormDesc,
    baseXp: typeof t.baseXp === "number" ? t.baseXp : undefined,
    xpPerLevel: typeof t.xpPerLevel === "number" ? t.xpPerLevel : undefined,
  }));
}

export function defaultConfigPaths(baseDir?: string): {
  zoneConfigPath: string;
  templatesPath: string;
} {
  const root = baseDir ?? path.resolve(__dirname, "..", "..");
  return {
    zoneConfigPath: path.join(root, "config", "encounters", "whiterun_plains.json"),
    templatesPath: path.join(root, "config", "monsters", "templates.json"),
  };
}

function validateZoneConfig(cfg: ZoneConfig, filePath: string): void {
  const required: (keyof ZoneConfig)[] = [
    "zoneId",
    "worldSpace",
    "activationRadius",
    "retentionRadius",
    "respawnSeconds",
    "maxAlive",
    "maxEncounters",
    "minimumEncounterDistance",
    "levelRange",
    "spawnPoints",
    "spawnTable",
  ];
  const cfgRecord = cfg as unknown as Record<string, unknown>;
  for (const key of required) {
    if (cfgRecord[key] === undefined) {
      throw new Error(`Zone config ${filePath} missing field: ${key}`);
    }
  }
  if (!cfg.despawnSeconds || cfg.despawnSeconds <= 0) {
    throw new Error(`Zone config ${filePath} requires positive despawnSeconds`);
  }
  if (cfg.clearRespawnSeconds == null || cfg.clearRespawnSeconds < 0) {
    throw new Error(`Zone config ${filePath} requires clearRespawnSeconds >= 0`);
  }
  if (!cfg.groupingDistance || cfg.groupingDistance <= 0) {
    throw new Error(`Zone config ${filePath} requires positive groupingDistance`);
  }
  if (!Array.isArray(cfg.spawnPoints) || cfg.spawnPoints.length === 0) {
    throw new Error(`Zone config ${filePath} requires spawnPoints`);
  }
  if (!Array.isArray(cfg.spawnTable) || cfg.spawnTable.length === 0) {
    throw new Error(`Zone config ${filePath} requires spawnTable`);
  }
  if (!Array.isArray(cfg.countDistribution) || cfg.countDistribution.length === 0) {
    throw new Error(`Zone config ${filePath} requires countDistribution`);
  }
  if (cfg.loot) {
    validateLootConfig(cfg.loot, filePath);
  }
}
