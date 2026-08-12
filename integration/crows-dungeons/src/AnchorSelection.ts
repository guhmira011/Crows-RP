import type { CatalogAnchor } from "./catalogTypes";

export type AnchorSelectionMode = "catalog-order";

export interface AnchorSelectionOptions {
  mode?: AnchorSelectionMode;
}

/**
 * V1: expand preset to N mobs → take first N anchors (catalog FormDesc order).
 * Never places two mobs on the same anchor.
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
