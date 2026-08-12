/** Central FormDesc helpers (SkyMP: hex:plugin — plugin casing is load-order sensitive). */

/** Map/lookup key: lowercase. Do NOT pass this to mp.getIdFromDesc / locationalData. */
export function normalizeFormDesc(desc: string | null | undefined): string {
  return String(desc || "").trim().toLowerCase();
}

/** Trim only — preserve plugin filename casing for SkyMP APIs. */
export function canonicalFormDesc(desc: string | null | undefined): string {
  return String(desc || "").trim();
}

export function isPlaceholderFormDesc(desc: string): boolean {
  const d = normalizeFormDesc(desc);
  return (
    !d ||
    d.startsWith("replace_with_") ||
    d === "cell_form_desc" ||
    d === "real_reference_desc"
  );
}
