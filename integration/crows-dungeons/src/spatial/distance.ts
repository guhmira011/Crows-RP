export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export function distSq3(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

export function dist3(a: Vec3, b: Vec3): number {
  return Math.sqrt(distSq3(a, b));
}

/** Minimum distance from point to any of the candidates. Infinity if empty. */
export function minDistanceToPoints(point: Vec3, candidates: Vec3[]): number {
  if (!candidates.length) return Number.POSITIVE_INFINITY;
  let best = Number.POSITIVE_INFINITY;
  for (const c of candidates) {
    const d = dist3(point, c);
    if (d < best) best = d;
  }
  return best;
}

export function parsePos(raw: unknown): Vec3 | null {
  if (!raw || typeof raw !== "object") return null;
  const loc = raw as { pos?: unknown };
  const pos = loc.pos;
  if (!Array.isArray(pos) || pos.length < 3) return null;
  const x = Number(pos[0]);
  const y = Number(pos[1]);
  const z = Number(pos[2]);
  if (![x, y, z].every((n) => Number.isFinite(n))) return null;
  return { x, y, z };
}
