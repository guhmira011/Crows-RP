import type { RandomSource } from "../rng";
import type {
  ContainerRewardWrite,
  GeneratedLootItem,
  InventoryEntry,
} from "./types";

/** Fisher–Yates shuffle using RandomSource (deterministic). */
export function shuffleDeterministic<T>(items: T[], random: RandomSource): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(random.next() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

function mergeEntry(map: Map<number, number>, baseId: number, count: number): void {
  if (count <= 0) return;
  map.set(baseId, (map.get(baseId) ?? 0) + count);
}

function toEntries(map: Map<number, number>): InventoryEntry[] {
  return [...map.entries()].map(([baseId, count]) => ({ baseId, count }));
}

/**
 * Global reward → per-container distribution.
 * Round-robin items after deterministic shuffle; gold split across 1..N containers.
 */
export function distributeRewards(opts: {
  containerIds: number[];
  itemRolls: GeneratedLootItem[];
  gold: number;
  goldBaseId: number;
  random: RandomSource;
}): ContainerRewardWrite[] {
  const { itemRolls, gold, goldBaseId, random } = opts;
  const containerIds = opts.containerIds.filter((id) => Number.isFinite(id) && id > 0);

  if (!containerIds.length) {
    return [];
  }

  const order = shuffleDeterministic(containerIds, random);
  const buckets = new Map<number, Map<number, number>>();
  for (const id of order) {
    buckets.set(id, new Map());
  }

  // Round-robin item rolls
  let idx = 0;
  for (const roll of itemRolls) {
    const cid = order[idx % order.length]!;
    mergeEntry(buckets.get(cid)!, roll.baseId, roll.count);
    idx += 1;
  }

  // Gold: distribute across 1..min(N, gold) containers (at least 1 if gold > 0)
  if (gold > 0) {
    const goldTargets = Math.max(
      1,
      Math.min(order.length, 1 + Math.floor(random.next() * order.length)),
    );
    const targets = order.slice(0, goldTargets);
    let remaining = gold;
    for (let i = 0; i < targets.length; i++) {
      const last = i === targets.length - 1;
      let share: number;
      if (last) {
        share = remaining;
      } else {
        const maxShare = Math.max(1, remaining - (targets.length - i - 1));
        share = Math.min(
          maxShare,
          1 + Math.floor(random.next() * maxShare),
        );
        share = Math.min(share, remaining);
      }
      if (share > 0) {
        mergeEntry(buckets.get(targets[i]!)!, goldBaseId, share);
        remaining -= share;
      }
    }
    if (remaining > 0) {
      mergeEntry(buckets.get(targets[0]!)!, goldBaseId, remaining);
    }
  }

  return order.map((containerId) => ({
    containerId,
    entries: toEntries(buckets.get(containerId)!),
  }));
}
