import * as fs from "node:fs";
import * as path from "node:path";
import type {
  DifficultyDef,
  RandomDungeonPreset,
} from "./RandomPresetSelector";
import { validateDifficulties, validatePresets } from "./RandomPresetSelector";

export function defaultDifficultiesPath(configRoot?: string): string {
  const root = configRoot || path.join(__dirname, "..", "..");
  return path.join(root, "config", "dungeons", "difficulties.json");
}

export function loadDifficultiesFile(filePath: string): DifficultyDef[] {
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  const list = Array.isArray(raw?.difficulties)
    ? raw.difficulties
    : Array.isArray(raw)
      ? raw
      : [];
  const difficulties = list as DifficultyDef[];
  validateDifficulties(difficulties);
  return difficulties;
}

export function loadRandomPresetsFromDir(
  dir: string,
  knownTemplateIds?: Set<string>,
): RandomDungeonPreset[] {
  if (!fs.existsSync(dir)) return [];
  const out: RandomDungeonPreset[] = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith(".json")) continue;
    const raw = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
    if (
      raw?.difficulty == null ||
      raw?.weight == null ||
      raw?.requiredAnchors == null
    ) {
      // Fixed-only preset (legacy generic_skeever) — skip for random pool
      continue;
    }
    const groups = Array.isArray(raw.groups)
      ? raw.groups
      : Array.isArray(raw.composition)
        ? raw.composition
        : [];
    const preset: RandomDungeonPreset = {
      id: String(raw.id),
      theme: String(raw.theme || "unknown"),
      difficulty: Number(raw.difficulty) as 1 | 2 | 3 | 4 | 5,
      weight: Number(raw.weight),
      requiredAnchors: Number(raw.requiredAnchors),
      enabled: raw.enabled !== false,
      groups: groups.map((g: { templateId: string; count: number; tier?: string }) => ({
        templateId: g.templateId,
        count: Number(g.count),
        tier: g.tier as "NORMAL" | "ELITE" | "BOSS" | undefined,
      })),
    };
    if (knownTemplateIds) {
      for (const g of preset.groups) {
        if (!knownTemplateIds.has(g.templateId)) {
          throw new Error(
            `preset ${preset.id}: unknown template ${g.templateId}`,
          );
        }
      }
    }
    out.push(preset);
  }
  validatePresets(out);
  return out;
}
