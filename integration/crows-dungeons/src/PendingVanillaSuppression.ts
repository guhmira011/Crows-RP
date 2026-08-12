import type { PendingVanillaSuppression } from "./catalogTypes";
import { normalizeFormDesc } from "./formDesc";
import type { SkyMpDungeonApi } from "./types";

export type SuppressionLogFn = (payload: Record<string, unknown>) => void;

export type SuppressResult = {
  /** Disable call succeeded (or actor already tracked as suppressed+disabled). */
  ok: boolean;
  /** isDisabled flipped false→true this call (new suppress or SkyMP re-enabled). */
  changed: boolean;
  /** First time this key entered the suppressed set. */
  newly: boolean;
};

/**
 * Best-effort vanilla ACHR suppression. Pending refs do NOT invalidate dungeons.
 * Passes original FormDesc casing to SkyMP (load order is case-sensitive).
 *
 * SkyMP may re-enable refs after pop-in — reinforce() re-applies isDisabled
 * only when currently enabled (never toggle enable→disable in steady-state;
 * that reintroduces ghosts into the MP sync grid and desyncs clients).
 */
export class PendingVanillaSuppressionQueue {
  private readonly pending = new Map<string, PendingVanillaSuppression>();
  private readonly suppressed = new Set<string>();
  /** dungeonId::normRef → formId once resolved */
  private readonly suppressedFormIds = new Map<string, number>();

  constructor(
    private readonly mp: SkyMpDungeonApi,
    private readonly log: SuppressionLogFn = () => undefined,
  ) {}

  private key(dungeonId: string, referenceFormDesc: string): string {
    return `${dungeonId}::${normalizeFormDesc(referenceFormDesc)}`;
  }

  trySuppress(dungeonId: string, referenceFormDesc: string): boolean {
    const original = String(referenceFormDesc || "").trim();
    const k = this.key(dungeonId, original);
    if (this.suppressed.has(k)) {
      // Re-apply only if SkyMP re-enabled the ACHR (no enable→disable toggle).
      const formId = this.suppressedFormIds.get(k);
      if (formId != null) this.ensureDisabled(formId);
      return true;
    }

    const formId = this.resolve(original);
    if (formId == null) {
      if (!this.pending.has(k)) {
        this.pending.set(k, { dungeonId, referenceFormDesc: original });
        this.log({
          event: "dungeon_anchor_suppression_pending",
          dungeonId,
          reference: original,
        });
      }
      return false;
    }

    return this.disable(dungeonId, original, formId).ok;
  }

  /**
   * Re-apply isDisabled for resolved suppressions that SkyMP re-enabled.
   * Does not toggle already-disabled actors (avoids MP sync-grid desync).
   */
  reinforce(dungeonId: string): number {
    let n = 0;
    const prefix = `${dungeonId}::`;
    for (const [k, formId] of this.suppressedFormIds) {
      if (!k.startsWith(prefix)) continue;
      if (this.ensureDisabled(formId).changed) n += 1;
    }
    return n;
  }

  /** True if this runtime formId is currently marked suppressed (any dungeon). */
  isSuppressedFormId(formId: number): boolean {
    const id = Number(formId);
    if (!Number.isFinite(id) || id <= 0) return false;
    for (const fid of this.suppressedFormIds.values()) {
      if (fid === id) return true;
    }
    return false;
  }

  /** Disable an arbitrary actor in a dungeon cell (extra vanilla not in catalog). */
  suppressFormId(
    dungeonId: string,
    formId: number,
    referenceHint?: string,
  ): SuppressResult {
    const id = Number(formId);
    if (!Number.isFinite(id) || id <= 0) {
      return { ok: false, changed: false, newly: false };
    }
    const hint = referenceHint || `formid:${id.toString(16)}`;
    const k = this.key(dungeonId, hint);
    return this.disable(dungeonId, hint, id, k);
  }

  /** Cheap pass — call from dungeon tick / presence. */
  flushPending(filterDungeonId?: string): number {
    let resolved = 0;
    for (const [k, item] of [...this.pending.entries()]) {
      if (filterDungeonId && item.dungeonId !== filterDungeonId) continue;
      const formId = this.resolve(item.referenceFormDesc);
      if (formId == null) continue;
      if (this.disable(item.dungeonId, item.referenceFormDesc, formId).ok) {
        this.pending.delete(k);
        resolved += 1;
      }
    }
    return resolved;
  }

  clearDungeon(dungeonId: string): void {
    for (const [k, item] of [...this.pending.entries()]) {
      if (item.dungeonId === dungeonId) this.pending.delete(k);
    }
    const prefix = `${dungeonId}::`;
    for (const k of [...this.suppressed]) {
      if (k.startsWith(prefix)) this.suppressed.delete(k);
    }
    for (const k of [...this.suppressedFormIds.keys()]) {
      if (k.startsWith(prefix)) this.suppressedFormIds.delete(k);
    }
  }

  listPending(dungeonId?: string): PendingVanillaSuppression[] {
    return [...this.pending.values()].filter(
      (p) => !dungeonId || p.dungeonId === dungeonId,
    );
  }

  private resolve(desc: string): number | null {
    try {
      if (!this.mp.getIdFromDesc) return null;
      const id = Number(this.mp.getIdFromDesc(desc));
      if (!Number.isFinite(id) || id <= 0) return null;
      return id;
    } catch {
      return null;
    }
  }

  /**
   * Steady-state disable: if already disabled, leave it alone.
   * If enabled (or unknown), set isDisabled=true once — never re-enable first.
   */
  private ensureDisabled(formId: number): { ok: boolean; changed: boolean } {
    try {
      if (!this.mp.set) return { ok: false, changed: false };
      let already = false;
      try {
        already = this.mp.get?.(formId, "isDisabled") === true;
      } catch {
        already = false;
      }
      if (already) return { ok: true, changed: false };
      this.mp.set(formId, "isDisabled", true);
      return { ok: true, changed: true };
    } catch {
      return { ok: false, changed: false };
    }
  }

  private disable(
    dungeonId: string,
    reference: string,
    formId: number,
    keyOverride?: string,
  ): SuppressResult {
    const k = keyOverride || this.key(dungeonId, reference);
    const newly = !this.suppressed.has(k);
    const result = this.ensureDisabled(formId);
    if (!result.ok) return { ok: false, changed: false, newly: false };
    this.suppressedFormIds.set(k, formId);
    if (newly) {
      this.suppressed.add(k);
      this.log({
        event: "dungeon_anchor_suppressed",
        dungeonId,
        reference,
        formId,
      });
    }
    this.pending.delete(k);
    return { ok: true, changed: result.changed, newly };
  }
}
