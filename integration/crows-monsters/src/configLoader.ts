import * as fs from "node:fs";
import * as path from "node:path";
import type { MonsterTemplate, ZoneConfig } from "./types";
import { parseFormId } from "./util/helpers";

export function loadZoneConfig(filePath: string): ZoneConfig {
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as ZoneConfig;
  validateZoneConfig(raw, filePath);
  return raw;
}

export function loadMonsterTemplates(filePath: string): MonsterTemplate[] {
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as {
    templates: Array<{
      templateId: string;
      displayName: string;
      baseFormId: string | number;
      baseFormDesc: string;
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
}
