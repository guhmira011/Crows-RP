import type { Clock, RandomSource, Vec3 } from "../types";

export function distance3(a: Vec3, b: Vec3): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export function parseFormId(value: string | number): number {
  if (typeof value === "number") return value >>> 0;
  const trimmed = value.trim().toLowerCase();
  if (trimmed.startsWith("0x")) return Number.parseInt(trimmed, 16) >>> 0;
  return Number.parseInt(trimmed, 10) >>> 0;
}

export class SystemClock implements Clock {
  now(): number {
    return Date.now();
  }
}

export class ManualClock implements Clock {
  constructor(private ms: number = 0) {}
  now(): number {
    return this.ms;
  }
  advance(ms: number): void {
    this.ms += ms;
  }
  set(ms: number): void {
    this.ms = ms;
  }
}

export class MathRandom implements RandomSource {
  next(): number {
    return Math.random();
  }
}

/** Deterministic RNG for tests (mulberry32). */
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
  return enabled[enabled.length - 1];
}

export function createEncounterId(clock: Clock, random: RandomSource): string {
  const suffix = Math.floor(random.next() * 1e6)
    .toString(16)
    .padStart(5, "0");
  return `enc_${clock.now().toString(36)}_${suffix}`;
}

export function createMonsterId(clock: Clock, random: RandomSource): string {
  const suffix = Math.floor(random.next() * 1e6)
    .toString(16)
    .padStart(5, "0");
  return `mon_${clock.now().toString(36)}_${suffix}`;
}

/** Small lateral offset so stacked monsters are not identical. */
export function offsetAround(center: Vec3, index: number, spacing = 80): Vec3 {
  const angle = (index * 2.399963) % (Math.PI * 2);
  const radius = spacing * (1 + (index % 3) * 0.35);
  return [
    center[0] + Math.cos(angle) * radius,
    center[1] + Math.sin(angle) * radius,
    center[2],
  ];
}
