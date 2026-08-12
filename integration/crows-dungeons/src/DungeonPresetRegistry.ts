import * as fs from "node:fs";
import * as path from "node:path";
import type {
  DungeonMobPoolEntry,
  DungeonPreset,
  MonsterTemplateRef,
} from "./catalogTypes";
import { listPoolTemplateIds } from "./RandomPresetSelector";

export class DungeonPresetRegistry {
  private readonly presets = new Map<string, DungeonPreset>();
  private readonly templates = new Map<string, MonsterTemplateRef>();

  registerPreset(preset: DungeonPreset): void {
    if (!preset?.id) throw new Error("preset.id required");
    const hasPools = preset.pools && Object.keys(preset.pools).length > 0;
    const hasGroups = Array.isArray(preset.groups) && preset.groups.length > 0;
    if (!hasPools && !hasGroups) {
      throw new Error(`preset ${preset.id}: pools or groups required`);
    }
    if (hasGroups) {
      for (const g of preset.groups!) {
        if (!g.templateId) {
          throw new Error(`preset ${preset.id}: templateId required`);
        }
        const count = Number(g.count);
        if (!Number.isFinite(count) || count < 1 || !Number.isInteger(count)) {
          throw new Error(`preset ${preset.id}: invalid count for ${g.templateId}`);
        }
      }
    }
    this.presets.set(preset.id, {
      id: preset.id,
      theme: preset.theme,
      weight: preset.weight,
      minAnchors: preset.minAnchors,
      maximumDifficulty: preset.maximumDifficulty,
      maxSameTemplateRatio: preset.maxSameTemplateRatio,
      requiredAnchors: preset.requiredAnchors,
      enabled: preset.enabled,
      difficulty: preset.difficulty,
      pools: preset.pools
        ? Object.fromEntries(
            Object.entries(preset.pools).map(([k, entries]) => [
              k,
              (entries as DungeonMobPoolEntry[]).map((e) => ({
                templateId: e.templateId,
                weight: Number(e.weight),
                maxPerRun: e.maxPerRun,
              })),
            ]),
          )
        : undefined,
      groups: hasGroups
        ? preset.groups!.map((g) => ({
            templateId: g.templateId,
            count: Number(g.count),
            tier: g.tier,
          }))
        : undefined,
    });
  }

  registerTemplate(t: MonsterTemplateRef): void {
    if (!t?.templateId) throw new Error("templateId required");
    this.templates.set(t.templateId, t);
  }

  loadPresetsDir(dir: string): void {
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir).sort()) {
      if (!name.endsWith(".json")) continue;
      const raw = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
      this.registerPreset(raw as DungeonPreset);
    }
  }

  loadTemplatesFile(filePath: string): void {
    if (!fs.existsSync(filePath)) {
      throw new Error(`templates file missing: ${filePath}`);
    }
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
    const list = Array.isArray(raw?.templates) ? raw.templates : Array.isArray(raw) ? raw : [];
    for (const t of list) {
      this.registerTemplate(t as MonsterTemplateRef);
    }
  }

  getPreset(id: string): DungeonPreset | undefined {
    return this.presets.get(id);
  }

  requirePreset(id: string): DungeonPreset {
    const p = this.getPreset(id);
    if (!p) throw new Error(`Unknown dungeon preset: ${id}`);
    return p;
  }

  getTemplate(id: string): MonsterTemplateRef | undefined {
    return this.templates.get(id);
  }

  requireTemplate(id: string): MonsterTemplateRef {
    const t = this.getTemplate(id);
    if (!t) throw new Error(`Unknown monster template: ${id}`);
    return t;
  }

  /** Expand legacy groups in declared order. */
  expandPreset(preset: DungeonPreset): string[] {
    return this.expandPresetPlan(preset).map((p) => p.templateId);
  }

  expandPresetPlan(
    preset: DungeonPreset,
  ): Array<{ templateId: string; tier?: "NORMAL" | "ELITE" | "BOSS" }> {
    const out: Array<{ templateId: string; tier?: "NORMAL" | "ELITE" | "BOSS" }> =
      [];
    for (const g of preset.groups || []) {
      for (let i = 0; i < g.count; i++) {
        out.push({ templateId: g.templateId, tier: g.tier });
      }
    }
    return out;
  }

  /** Theme presets eligible for random selection (weight + pools). */
  listRandomPresets(): DungeonPreset[] {
    return [...this.presets.values()].filter(
      (p) =>
        p.enabled !== false &&
        p.weight != null &&
        p.weight > 0 &&
        p.pools &&
        Object.keys(p.pools).length > 0,
    );
  }

  templateIds(): string[] {
    return [...this.templates.keys()];
  }

  /**
   * Fill N anchors with the primary template (first group), ignoring counts.
   * Legacy fixed-mode helper.
   */
  expandFillAllAnchors(preset: DungeonPreset, anchorCount: number): string[] {
    if (!preset.groups?.length) {
      throw new Error(`preset ${preset.id}: no groups for fill-all legacy`);
    }
    const templateId = preset.groups[0].templateId;
    const n = Math.max(0, Math.floor(Number(anchorCount) || 0));
    return Array.from({ length: n }, () => templateId);
  }

  primaryTemplateId(preset: DungeonPreset): string {
    if (preset.groups?.length) return preset.groups[0].templateId;
    if (preset.pools) {
      const ids = listPoolTemplateIds(preset.pools);
      if (ids.length) return ids[0]!;
    }
    throw new Error(`preset ${preset.id}: no template`);
  }

  validatePresetTemplates(preset: DungeonPreset): string[] {
    const missing: string[] = [];
    const ids = new Set<string>();
    for (const g of preset.groups || []) ids.add(g.templateId);
    if (preset.pools) {
      for (const id of listPoolTemplateIds(preset.pools)) ids.add(id);
    }
    for (const id of ids) {
      if (!this.templates.has(id)) missing.push(id);
    }
    return missing;
  }

  totalMobs(preset: DungeonPreset): number {
    return this.expandPreset(preset).length;
  }
}

export function defaultPresetsDir(configRoot?: string): string {
  const root = configRoot || path.join(__dirname, "..", "..");
  return path.join(root, "config", "dungeons", "presets");
}
