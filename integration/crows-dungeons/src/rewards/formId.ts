import { isPlaceholderFormDesc, normalizeFormDesc } from "../formDesc";

/** Parse `hex:Plugin.esm` (or `0xHEX`) into a numeric baseId. */
export function parseLootBaseId(baseFormDesc: string): number {
  const raw = String(baseFormDesc || "").trim();
  if (!raw) return 0;
  if (raw.startsWith("0x") || raw.startsWith("0X")) {
    const n = Number.parseInt(raw, 16);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
  const hex = raw.split(":")[0]?.trim() ?? "";
  if (!hex) return 0;
  const n = Number.parseInt(hex, 16);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function isValidLootBaseFormDesc(desc: string): boolean {
  const d = String(desc || "").trim();
  if (!d || isPlaceholderFormDesc(d)) return false;
  if (d.includes(":")) {
    const [hex, plugin] = d.split(":");
    if (!hex || !plugin?.trim()) return false;
    const n = Number.parseInt(hex.trim(), 16);
    return Number.isFinite(n) && n > 0;
  }
  if (d.startsWith("0x") || d.startsWith("0X")) {
    const n = Number.parseInt(d, 16);
    return Number.isFinite(n) && n > 0;
  }
  return false;
}

export function canonicalLootFormDesc(desc: string): string {
  const d = String(desc || "").trim();
  if (d.includes(":")) {
    const [hex, ...rest] = d.split(":");
    const plugin = rest.join(":");
    return `${hex.trim().toLowerCase()}:${plugin.trim()}`;
  }
  return normalizeFormDesc(d);
}

/** FNV-1a style mix for deterministic reward seeds (server-side only). */
export function deriveRewardSeed(
  dungeonId: string,
  generation: number,
  salt: number,
): number {
  let h = (salt >>> 0) ^ 0x811c9dc5;
  const s = `${dungeonId}|${generation}|crows-dungeon-reward`;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h >>> 0;
}
