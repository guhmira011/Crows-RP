import type { CatalogAnchor, MonsterTemplateRef } from "./catalogTypes";
import { normalizeFormDesc } from "./formDesc";
import { dist3, parsePos, type Vec3 } from "./spatial/distance";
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

export interface SpawnOneRequest {
  dungeonId: string;
  cellFormDesc: string;
  generation: number;
  templateId: string;
  anchor: CatalogAnchor;
  resolveTemplate: (templateId: string) => MonsterTemplateRef;
  resolveBaseFormId: (template: MonsterTemplateRef) => number;
  /** When true, invalid read-back fails the spawn (progressive). */
  requireConfirm?: boolean;
  distanceToNearestPlayer?: number | null;
  expectedPos?: Vec3;
  /** Max distance from expected anchor for position plausibility. Default 1000. */
  maxPosDrift?: number;
}

export interface SpawnConfirmInfo {
  ok: boolean;
  reason?: string;
  cell?: string;
  pos?: Vec3 | null;
  isDisabled?: boolean | null;
  isDead?: boolean | null;
  type?: string | null;
  distanceToNearestPlayer?: number | null;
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
      const one = this.spawnOne({
        dungeonId: req.dungeonId,
        cellFormDesc: req.cellFormDesc,
        generation: req.generation,
        templateId: req.templateIds[i]!,
        anchor: req.anchors[i]!,
        resolveTemplate: req.resolveTemplate,
        resolveBaseFormId: req.resolveBaseFormId,
        // fill_all keeps legacy behaviour: log confirm but still register
        requireConfirm: false,
      });
      if (!one.ok) {
        return {
          ok: false,
          reason: one.reason,
          spawned,
        };
      }
      spawned.push(one.mob);
    }
    return { ok: true, mobs: spawned };
  }

  /**
   * Materialize a single planned mob. When requireConfirm=true, invalid
   * read-back disables the actor and returns failure (no registry insert).
   */
  spawnOne(req: SpawnOneRequest):
    | { ok: true; mob: SpawnedDungeonMob; confirm: SpawnConfirmInfo }
    | { ok: false; reason: string; confirm?: SpawnConfirmInfo; formId?: number } {
    if (!this.mp.place || !this.mp.set) {
      return { ok: false, reason: "mp.place_or_set_unavailable" };
    }
    try {
      const template = req.resolveTemplate(req.templateId);
      const baseFormId = req.resolveBaseFormId(template);
      if (!Number.isFinite(baseFormId) || baseFormId <= 0) {
        return { ok: false, reason: `invalid_baseFormId:${req.templateId}` };
      }
      const formId = Number(this.mp.place(baseFormId));
      if (!Number.isFinite(formId) || formId <= 0) {
        return { ok: false, reason: `place_failed:${req.templateId}` };
      }
      const expectedPos: Vec3 = req.expectedPos ?? {
        x: req.anchor.position.x,
        y: req.anchor.position.y,
        z: req.anchor.position.z,
      };
      this.mp.set(formId, "locationalData", {
        cellOrWorldDesc: req.cellFormDesc,
        pos: [expectedPos.x, expectedPos.y, expectedPos.z],
        rot: [
          req.anchor.rotation.x,
          req.anchor.rotation.y,
          req.anchor.rotation.z,
        ],
      });

      const confirm = this.readBackConfirm(formId, req.cellFormDesc, {
        expectedPos,
        maxPosDrift: req.maxPosDrift ?? 1000,
        distanceToNearestPlayer: req.distanceToNearestPlayer ?? null,
      });

      this.log({
        event: confirm.ok
          ? "dungeon_mob_spawn_confirm"
          : "dungeon_mob_spawn_invalid",
        level: confirm.ok ? "INFO" : "WARN",
        dungeonId: req.dungeonId,
        generation: req.generation,
        formId,
        templateId: req.templateId,
        anchor: normalizeFormDesc(req.anchor.referenceFormDesc),
        cell: confirm.cell || null,
        expectedCell: req.cellFormDesc,
        actualCell: confirm.cell || null,
        actualPos: confirm.pos
          ? [confirm.pos.x, confirm.pos.y, confirm.pos.z]
          : null,
        isDisabled: confirm.isDisabled,
        isDead: confirm.isDead,
        type: confirm.type,
        distanceToNearestPlayer: confirm.distanceToNearestPlayer ?? null,
        reason: confirm.reason ?? null,
      });

      if (req.requireConfirm && !confirm.ok) {
        try {
          this.mp.set(formId, "isDisabled", true);
        } catch {
          /* ignore */
        }
        return {
          ok: false,
          reason: confirm.reason || "spawn_confirm_failed",
          confirm,
          formId,
        };
      }

      const mob: SpawnedDungeonMob = {
        formId,
        templateId: req.templateId,
        anchorReference: normalizeFormDesc(req.anchor.referenceFormDesc),
        baseFormDesc:
          normalizeFormDesc(template.baseFormDesc) ||
          normalizeFormDesc(req.anchor.baseFormDesc),
      };
      this.log({
        event: "dungeon_preset_spawn",
        dungeonId: req.dungeonId,
        generation: req.generation,
        formId,
        templateId: req.templateId,
        anchor: mob.anchorReference,
      });
      return { ok: true, mob, confirm };
    } catch (err) {
      return {
        ok: false,
        reason: `spawn_failed:${req.templateId}:${String(err)}`,
      };
    }
  }

  private readBackConfirm(
    formId: number,
    expectedCell: string,
    opts: {
      expectedPos: Vec3;
      maxPosDrift: number;
      distanceToNearestPlayer: number | null;
    },
  ): SpawnConfirmInfo {
    const info: SpawnConfirmInfo = {
      ok: true,
      distanceToNearestPlayer: opts.distanceToNearestPlayer,
    };
    try {
      info.type = String(this.mp.get?.(formId, "type") ?? "");
      info.isDisabled = this.mp.get?.(formId, "isDisabled") === true;
      info.isDead = this.mp.get?.(formId, "isDead") === true;
      const loc = this.mp.get?.(formId, "locationalData");
      info.pos = parsePos(loc);
      info.cell = String(
        (loc as { cellOrWorldDesc?: string } | undefined)?.cellOrWorldDesc ||
          this.mp.get?.(formId, "worldOrCellDesc") ||
          "",
      );

      const want = String(expectedCell || "").toLowerCase();
      const got = info.cell.toLowerCase();
      // type check is best-effort — many mp stubs omit type
      if (info.type && /object|item|container/i.test(info.type)) {
        info.ok = false;
        info.reason = `invalid_type:${info.type}`;
      }
      if (!got) {
        info.ok = false;
        info.reason = info.reason || "missing_cell_after_locationalData";
      } else if (
        want &&
        got !== want &&
        !got.startsWith(want.split(":")[0]!)
      ) {
        info.ok = false;
        info.reason = info.reason || `wrong_cell:${info.cell}`;
      }
      if (info.isDisabled) {
        info.ok = false;
        info.reason = info.reason || "disabled_after_spawn";
      }
      if (info.isDead) {
        info.ok = false;
        info.reason = info.reason || "dead_after_spawn";
      }
      if (info.pos) {
        const drift = dist3(info.pos, opts.expectedPos);
        if (drift > opts.maxPosDrift) {
          info.ok = false;
          info.reason = info.reason || `pos_drift:${Math.round(drift)}`;
        }
      }
    } catch (err) {
      info.ok = false;
      info.reason = `confirm_probe_failed:${String(err)}`;
    }
    return info;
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
