import type { MonsterTemplate } from "./types";

export class MonsterTemplateRegistry {
  private readonly templates = new Map<string, MonsterTemplate>();

  registerAll(templates: MonsterTemplate[]): void {
    for (const t of templates) {
      this.templates.set(t.templateId, t);
    }
  }

  get(templateId: string): MonsterTemplate | undefined {
    return this.templates.get(templateId);
  }

  list(): MonsterTemplate[] {
    return [...this.templates.values()];
  }

  require(templateId: string): MonsterTemplate {
    const t = this.templates.get(templateId);
    if (!t) throw new Error(`Unknown monster template: ${templateId}`);
    return t;
  }
}
