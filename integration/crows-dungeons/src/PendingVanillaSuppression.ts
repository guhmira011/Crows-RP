import type { PendingVanillaSuppression } from "./catalogTypes";
import { normalizeFormDesc } from "./formDesc";
import type { SkyMpDungeonApi } from "./types";

export type SuppressionLogFn = (payload: Record<string, unknown>) => void;

/**
 * Best-effort vanilla ACHR suppression. Pending refs do NOT invalidate dungeons.
 * Passes original FormDesc casing to SkyMP (load order is case-sensitive).
 *
 * SkyMP may re-enable refs after pop-in — reinforce() re-applies isDisabled.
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
      // Re-apply in case SkyMP re-enabled the ACHR after discovery/pop-in.
      const formId = this.suppressedFormIds.get(k);
      if (formId != null) this.applyDisabled(formId);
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

    return this.disable(dungeonId, original, formId);
  }

  /** Re-apply isDisabled for all resolved suppressions of a dungeon. */
  reinforce(dungeonId: string): number {
    let n = 0;
    const prefix = `${dungeonId}::`;
    for (const [k, formId] of this.suppressedFormIds) {
      if (!k.startsWith(prefix)) continue;
      if (this.applyDisabled(formId)) n += 1;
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
  suppressFormId(dungeonId: string, formId: number, referenceHint?: string): boolean {
    const id = Number(formId);
    if (!Number.isFinite(id) || id <= 0) return false;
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
      if (this.disable(item.dungeonId, item.referenceFormDesc, formId)) {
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

  private applyDisabled(formId: number): boolean {
    try {
      if (!this.mp.set) return false;
      // SkyMP Disable() early-returns when already disabled and skips
      // RemoveFromGridAndUnsubscribeAll. Toggle enable→disable so pop-in /
      // hoster AI actually drop the ACHR from the sync grid.
      try {
        if (this.mp.get?.(formId, "isDisabled") === true) {
          this.mp.set(formId, "isDisabled", false);
        }
      } catch {
        // best-effort toggle
      }
      this.mp.set(formId, "isDisabled", true);
      return true;
    } catch {
      return false;
    }
  }

  private disable(
    dungeonId: string,
    reference: string,
    formId: number,
    keyOverride?: string,
  ): boolean {
    const k = keyOverride || this.key(dungeonId, reference);
    if (!this.applyDisabled(formId)) return false;
    this.suppressedFormIds.set(k, formId);
    if (!this.suppressed.has(k)) {
      this.suppressed.add(k);
      this.log({
        event: "dungeon_anchor_suppressed",
        dungeonId,
        reference,
        formId,
      });
    }
    this.pending.delete(k);
    return true;
  }
}
