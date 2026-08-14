/** Form IDs do Skyrim/SkyMP chegam no JS como int32 assinado (ex.: 0xFF000005 → -16777211). */

export function toUnsignedFormId(id: unknown): number {
  const n = Number(id);
  if (!Number.isFinite(n) || n === 0) return 0;
  return n >>> 0;
}

export function isRemotePlayerFormId(id: unknown): boolean {
  const n = toUnsignedFormId(id);
  // Player actors SkyMP: 0xFF000000+.
  return n >= 0xff000000;
}

export function isValidActorFormId(id: unknown): boolean {
  return toUnsignedFormId(id) > 0;
}
