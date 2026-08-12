/** Injectable RNG — mirrors crows-monsters RandomSource / SeededRandom. */

export interface RandomSource {
  next(): number;
}

export class MathRandom implements RandomSource {
  next(): number {
    return Math.random();
  }
}

/** Deterministic mulberry32 RNG for tests / simulation. */
export class SeededRandom implements RandomSource {
  private state: number;
  constructor(seed: number) {
    this.state = seed >>> 0;
  }
  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

export function pickWeighted<T extends { weight: number }>(
  items: T[],
  random: RandomSource,
): T {
  const enabled = items.filter((i) => i.weight > 0);
  if (enabled.length === 0) {
    throw new Error("pickWeighted: empty list");
  }
  const total = enabled.reduce((sum, i) => sum + i.weight, 0);
  let roll = random.next() * total;
  for (const item of enabled) {
    roll -= item.weight;
    if (roll <= 0) return item;
  }
  return enabled[enabled.length - 1]!;
}
