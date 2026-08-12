import type { CatalogAnchor, MonsterTemplateRef } from "./catalogTypes";
import { normalizeFormDesc } from "./formDesc";
import type { SkyMpDungeonApi } from "./types";

export interface SpawnedDungeonMob {
  formId: number;
  templateId: string;
  anchorReference: string;
  baseFormDesc: string;
}

export interface PresetSpawnRequest {
  dungeonId: string;
  cellFormDesc: string;
  generation: number;
  templateIds: string[];
  anchors: CatalogAnchor[];
  resolveTemplate: (templateId: string) => MonsterTemplateRef;
  resolveBaseFormId: (template: MonsterTemplateRef) => number;
}

/**
 * Spawn Crows mobs using catalog layout poses (not runtime ACHR locationalData).
 */
export class PresetDungeonSpawner {
  constructor(
    private readonly mp: SkyMpDungeonApi,
    private readonly log: (payload: Record<string, unknown>) => void = () =>
      undefined,
  ) {}

  spawnAll(req: PresetSpawnRequest): {
    ok: true;
    mobs: SpawnedDungeonMob[];
  } | {
    ok: false;
    reason: string;
    spawned: SpawnedDungeonMob[];
  } {
    const spawned: SpawnedDungeonMob[] = [];
    if (req.templateIds.length !== req.anchors.length) {
      return {
        ok: false,
        reason: `anchor_template_mismatch:${req.templateIds.length}:${req.anchors.length}`,
        spawned,
      };
    }
    if (!this.mp.place || !this.mp.set) {
      return { ok: false, reason: "mp.place_or_set_unavailable", spawned };
    }

    for (let i = 0; i < req.templateIds.length; i++) {
      const templateId = req.templateIds[i];
      const anchor = req.anchors[i];
      try {
        const template = req.resolveTemplate(templateId);
        const baseFormId = req.resolveBaseFormId(template);
        if (!Number.isFinite(baseFormId) || baseFormId <= 0) {
          throw new Error(`invalid_baseFormId:${templateId}`);
        }
        const formId = Number(this.mp.place(baseFormId));
        if (!Number.isFinite(formId) || formId <= 0) {
          throw new Error(`place_failed:${templateId}`);
        }
        this.mp.set(formId, "locationalData", {
          cellOrWorldDesc: req.cellFormDesc,
          pos: [anchor.position.x, anchor.position.y, anchor.position.z],
          rot: [anchor.rotation.x, anchor.rotation.y, anchor.rotation.z],
        });
        const mob: SpawnedDungeonMob = {
          formId,
          templateId,
          anchorReference: normalizeFormDesc(anchor.referenceFormDesc),
          baseFormDesc:
            normalizeFormDesc(template.baseFormDesc) ||
            normalizeFormDesc(anchor.baseFormDesc),
        };
        spawned.push(mob);
        this.log({
          event: "dungeon_preset_spawn",
          dungeonId: req.dungeonId,
          generation: req.generation,
          formId,
          templateId,
          anchor: mob.anchorReference,
        });
      } catch (err) {
        return {
          ok: false,
          reason: `spawn_failed:${templateId}:${String(err)}`,
          spawned,
        };
      }
    }
    return { ok: true, mobs: spawned };
  }

  /** Prefer isDisabled — do not destroyActor (known segfault risk). */
  cleanupMobs(formIds: number[]): void {
    for (const formId of formIds) {
      try {
        this.mp.set?.(Number(formId), "isDisabled", true);
        this.log({
          event: "dungeon_preset_mob_disabled",
          formId: Number(formId),
        });
      } catch {
        // ignore
      }
    }
  }
}

export function parseBaseFormId(template: MonsterTemplateRef): number {
  if (typeof template.baseFormId === "number") return template.baseFormId;
  if (typeof template.baseFormId === "string") {
    const s = template.baseFormId.trim();
    if (s.startsWith("0x") || s.startsWith("0X")) return Number.parseInt(s, 16);
    const n = Number(s);
    if (Number.isFinite(n)) return n;
  }
  if (template.baseFormDesc) {
    const hex = String(template.baseFormDesc).split(":")[0];
    const n = Number.parseInt(hex, 16);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}
