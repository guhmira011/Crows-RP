import * as fs from "node:fs";
import * as path from "node:path";
import type {
  DifficultyDef,
  RandomDungeonPreset,
} from "./RandomPresetSelector";
import {
  DEFAULT_HIGH_MOB_COUNT_WARNING,
  resolveMinAnchors,
  validateDifficulties,
  validatePresets,
} from "./RandomPresetSelector";
import type { DungeonMobPoolEntry } from "./catalogTypes";

export function defaultDifficultiesPath(configRoot?: string): string {
  const root = configRoot || path.join(__dirname, "..", "..");
  return path.join(root, "config", "dungeons", "difficulties.json");
}

export interface DifficultiesFile {
  difficulties: DifficultyDef[];
  highMobCountWarning: number;
}

export function loadDifficultiesFile(filePath: string): DifficultyDef[] {
  return loadDifficultiesBundle(filePath).difficulties;
}

export function loadDifficultiesBundle(filePath: string): DifficultiesFile {
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  const list = Array.isArray(raw?.difficulties)
    ? raw.difficulties
    : Array.isArray(raw)
      ? raw
      : [];
  const difficulties = list.map((d: Partial<DifficultyDef> & { id: number }) => {
    const id = Number(d.id) as DifficultyDef["id"];
    return {
      id,
      name: String(d.name || ""),
      weight: Number(d.weight),
      rankDistribution: (d.rankDistribution || {}) as Record<string, number>,
      eliteRatio: Number(
        (d as { eliteRatio?: number }).eliteRatio ??
          (d as { eliteCount?: number }).eliteCount ??
          0,
      ),
      mobCount:
        d.mobCount != null && Number.isFinite(Number(d.mobCount))
          ? Number(d.mobCount)
          : undefined,
    } satisfies DifficultyDef;
  });
  validateDifficulties(difficulties);
  const highMobCountWarning = Number(
    raw?.highMobCountWarning ?? DEFAULT_HIGH_MOB_COUNT_WARNING,
  );
  return {
    difficulties,
    highMobCountWarning:
      Number.isFinite(highMobCountWarning) && highMobCountWarning > 0
        ? highMobCountWarning
        : DEFAULT_HIGH_MOB_COUNT_WARNING,
  };
}

function parsePoolEntry(raw: {
  templateId?: string;
  weight?: number;
  maxPerRun?: number;
}): DungeonMobPoolEntry {
  return {
    templateId: String(raw.templateId || ""),
    weight: Number(raw.weight),
    maxPerRun:
      raw.maxPerRun != null ? Number(raw.maxPerRun) : undefined,
  };
}

/**
 * Load theme presets (pools-by-rank). Skips fixed-only files without weight/pools.
 * Legacy groups+difficulty files are rejected unless they also have pools.
 */
export function loadRandomPresetsFromDir(
  dir: string,
  knownTemplateIds?: Set<string>,
): RandomDungeonPreset[] {
  if (!fs.existsSync(dir)) return [];
  const out: RandomDungeonPreset[] = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith(".json")) continue;
    const raw = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
    if (raw?.weight == null) continue;
    if (!raw?.pools || typeof raw.pools !== "object") continue;

    const pools: Record<string, DungeonMobPoolEntry[]> = {};
    for (const [rank, entries] of Object.entries(raw.pools)) {
      if (!Array.isArray(entries)) continue;
      pools[String(rank)] = entries.map((e) =>
        parsePoolEntry(e as { templateId?: string; weight?: number; maxPerRun?: number }),
      );
    }

    const preset: RandomDungeonPreset = {
      id: String(raw.id),
      theme: String(raw.theme || raw.id),
      weight: Number(raw.weight),
      pools,
      minAnchors:
        raw.minAnchors != null
          ? Number(raw.minAnchors)
          : resolveMinAnchors({ minAnchors: undefined }),
      maximumDifficulty:
        raw.maximumDifficulty != null
          ? (Number(raw.maximumDifficulty) as 1 | 2 | 3 | 4 | 5)
          : undefined,
      maxSameTemplateRatio:
        raw.maxSameTemplateRatio != null
          ? Number(raw.maxSameTemplateRatio)
          : 0.5,
      enabled: raw.enabled !== false,
    };

    if (knownTemplateIds) {
      for (const entries of Object.values(preset.pools)) {
        for (const e of entries) {
          if (!knownTemplateIds.has(e.templateId)) {
            throw new Error(
              `preset ${preset.id}: unknown template ${e.templateId}`,
            );
          }
        }
      }
    }
    out.push(preset);
  }
  validatePresets(out);
  return out;
}
