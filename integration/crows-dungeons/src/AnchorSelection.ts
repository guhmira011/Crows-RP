import type { CatalogAnchor } from "./catalogTypes";
import { normalizeFormDesc } from "./formDesc";

export type AnchorSelectionMode = "catalog-order" | "shuffled-reuse";

export interface AnchorSelectionOptions {
  mode?: AnchorSelectionMode;
}

/**
 * Legacy: expand preset to N mobs → take first N anchors (catalog FormDesc order).
 * Requires anchors.length >= mobCount. Never places two mobs on the same anchor
 * within a single spawn batch.
 */
export function selectAnchorsForPreset(
  anchors: CatalogAnchor[],
  mobCount: number,
  _options?: AnchorSelectionOptions,
): { ok: true; selected: CatalogAnchor[] } | { ok: false; reason: string } {
  const n = Number(mobCount);
  if (!Number.isFinite(n) || n < 1) {
    return { ok: false, reason: "invalid_mob_count" };
  }
  if (!Array.isArray(anchors) || anchors.length < n) {
    return {
      ok: false,
      reason: `insufficient_anchors:need=${n}:have=${anchors?.length ?? 0}`,
    };
  }
  return { ok: true, selected: anchors.slice(0, n) };
}

/** Resolve catalog anchors by reference FormDesc (order preserved). */
export function resolveAnchorsByReferences(
  allAnchors: CatalogAnchor[],
  references: string[],
): { ok: true; selected: CatalogAnchor[] } | { ok: false; reason: string } {
  const byRef = new Map<string, CatalogAnchor>();
  for (const a of allAnchors || []) {
    byRef.set(normalizeFormDesc(a.referenceFormDesc), a);
  }
  const selected: CatalogAnchor[] = [];
  for (const ref of references) {
    const hit = byRef.get(normalizeFormDesc(ref));
    if (!hit) {
      return { ok: false, reason: `anchor_ref_missing:${ref}` };
    }
    selected.push(hit);
  }
  return { ok: true, selected };
}
