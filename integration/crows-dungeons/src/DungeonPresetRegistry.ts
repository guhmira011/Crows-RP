import * as fs from "node:fs";
import * as path from "node:path";
import type { DungeonPreset, MonsterTemplateRef } from "./catalogTypes";

export class DungeonPresetRegistry {
  private readonly presets = new Map<string, DungeonPreset>();
  private readonly templates = new Map<string, MonsterTemplateRef>();

  registerPreset(preset: DungeonPreset): void {
    if (!preset?.id) throw new Error("preset.id required");
    if (!Array.isArray(preset.groups) || preset.groups.length === 0) {
      throw new Error(`preset ${preset.id}: groups required`);
    }
    for (const g of preset.groups) {
      if (!g.templateId) throw new Error(`preset ${preset.id}: templateId required`);
      const count = Number(g.count);
      if (!Number.isFinite(count) || count < 1 || !Number.isInteger(count)) {
        throw new Error(`preset ${preset.id}: invalid count for ${g.templateId}`);
      }
    }
    this.presets.set(preset.id, {
      id: preset.id,
      theme: preset.theme,
      difficulty: preset.difficulty,
      weight: preset.weight,
      requiredAnchors: preset.requiredAnchors,
      enabled: preset.enabled,
      groups: preset.groups.map((g) => ({
        templateId: g.templateId,
        count: Number(g.count),
        tier: g.tier,
      })),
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

  /** Expand groups in declared order — deterministic, no shuffle. */
  expandPreset(preset: DungeonPreset): string[] {
    return this.expandPresetPlan(preset).map((p) => p.templateId);
  }

  expandPresetPlan(
    preset: DungeonPreset,
  ): Array<{ templateId: string; tier?: "NORMAL" | "ELITE" | "BOSS" }> {
    const out: Array<{ templateId: string; tier?: "NORMAL" | "ELITE" | "BOSS" }> =
      [];
    for (const g of preset.groups) {
      for (let i = 0; i < g.count; i++) {
        out.push({ templateId: g.templateId, tier: g.tier });
      }
    }
    return out;
  }

  /** Random-pool presets (have difficulty + weight + requiredAnchors). */
  listRandomPresets(): DungeonPreset[] {
    return [...this.presets.values()].filter(
      (p) =>
        p.enabled !== false &&
        p.difficulty != null &&
        p.weight != null &&
        p.requiredAnchors != null,
    );
  }

  templateIds(): string[] {
    return [...this.templates.keys()];
  }

  /**
   * Fill N anchors with the primary template (first group), ignoring counts.
   */
  expandFillAllAnchors(preset: DungeonPreset, anchorCount: number): string[] {
    if (!preset.groups.length) throw new Error(`preset ${preset.id}: no groups`);
    const templateId = preset.groups[0].templateId;
    const n = Math.max(0, Math.floor(Number(anchorCount) || 0));
    return Array.from({ length: n }, () => templateId);
  }

  primaryTemplateId(preset: DungeonPreset): string {
    if (!preset.groups.length) throw new Error(`preset ${preset.id}: no groups`);
    return preset.groups[0].templateId;
  }

  validatePresetTemplates(preset: DungeonPreset): string[] {
    const missing: string[] = [];
    for (const g of preset.groups) {
      if (!this.templates.has(g.templateId)) missing.push(g.templateId);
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
