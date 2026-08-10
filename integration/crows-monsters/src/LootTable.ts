import type { InventoryEntry, LootTableEntry, RandomSource, ZoneLootConfig } from "./types";
import { pickWeighted } from "./util/helpers";

/** Sorteia 0..N stacks de loot a partir da tabela da zona. */
export function rollMonsterLoot(
  loot: ZoneLootConfig,
  random: RandomSource,
): InventoryEntry[] {
  const min = Math.max(0, Math.floor(loot.countMin));
  const max = Math.max(min, Math.floor(loot.countMax));
  const span = max - min + 1;
  const stackCount = min + Math.floor(random.next() * span);
  if (stackCount <= 0 || loot.entries.length === 0) return [];

  const byBase = new Map<number, number>();
  for (let i = 0; i < stackCount; i++) {
    const picked = pickWeighted(loot.entries, random);
    const cMin = Math.max(1, Math.floor(picked.countMin));
    const cMax = Math.max(cMin, Math.floor(picked.countMax));
    const count = cMin + Math.floor(random.next() * (cMax - cMin + 1));
    byBase.set(picked.baseFormId, (byBase.get(picked.baseFormId) ?? 0) + count);
  }

  return [...byBase.entries()].map(([baseId, count]) => ({ baseId, count }));
}

export function validateLootConfig(loot: ZoneLootConfig, context: string): void {
  if (loot.countMin < 0 || loot.countMax < loot.countMin) {
    throw new Error(`${context}: loot countMin/countMax inválidos`);
  }
  if (!Array.isArray(loot.entries) || loot.entries.length === 0) {
    throw new Error(`${context}: loot.entries vazio`);
  }
  for (const e of loot.entries) {
    if (!e.baseFormId || e.weight <= 0) {
      throw new Error(`${context}: loot entry inválida`);
    }
    if (e.countMin < 1 || e.countMax < e.countMin) {
      throw new Error(`${context}: loot countMin/countMax de entry inválidos`);
    }
  }
}

export type { LootTableEntry };
