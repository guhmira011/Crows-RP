import { cloneInventory, readInventory, writeInventory } from "./inventoryClone";
import type {
  BaselineStatus,
  InventorySnapshot,
  SkyMpDungeonApi,
} from "./types";

export interface ContainerBaselineRecord {
  containerId: number;
  dungeonId: string;
  status: BaselineStatus;
  inventory?: InventorySnapshot;
  kind: "stash" | "cell";
}

/**
 * Baselines for protected containers. Never overwrite OK after capture.
 * CLEARED discovery without prior snapshot → UNKNOWN (no auto-baseline).
 */
export class DungeonContainerBaselineRegistry {
  private readonly records = new Map<number, ContainerBaselineRecord>();

  get(containerId: number): ContainerBaselineRecord | undefined {
    return this.records.get(Number(containerId));
  }

  listForDungeon(dungeonId: string): ContainerBaselineRecord[] {
    return [...this.records.values()].filter((r) => r.dungeonId === dungeonId);
  }

  /**
   * Capture baseline during ACTIVE / boot. Idempotent — ignores if OK already.
   */
  captureIfNeeded(
    mp: SkyMpDungeonApi,
    dungeonId: string,
    containerId: number,
    kind: "stash" | "cell",
  ): ContainerBaselineRecord {
    const id = Number(containerId);
    const existing = this.records.get(id);
    if (existing?.status === "OK" && existing.inventory) {
      return existing;
    }
    const snap = cloneInventory(readInventory(mp.get, id));
    const rec: ContainerBaselineRecord = {
      containerId: id,
      dungeonId,
      status: "OK",
      inventory: snap,
      kind,
    };
    this.records.set(id, rec);
    return rec;
  }

  markUnknown(dungeonId: string, containerId: number, kind: "stash" | "cell"): void {
    const id = Number(containerId);
    const existing = this.records.get(id);
    if (existing?.status === "OK") return;
    this.records.set(id, {
      containerId: id,
      dungeonId,
      status: "UNKNOWN",
      kind,
    });
  }

  restore(mp: SkyMpDungeonApi, containerId: number): boolean {
    const rec = this.records.get(Number(containerId));
    if (!rec || rec.status !== "OK" || !rec.inventory) return false;
    writeInventory(mp.set, Number(containerId), rec.inventory);
    return true;
  }

  /** Explicit stashes only — serializable for restart. */
  exportStashBaselines(): Array<{
    containerId: number;
    dungeonId: string;
    inventory: InventorySnapshot;
  }> {
    const out: Array<{
      containerId: number;
      dungeonId: string;
      inventory: InventorySnapshot;
    }> = [];
    for (const r of this.records.values()) {
      if (r.kind !== "stash" || r.status !== "OK" || !r.inventory) continue;
      out.push({
        containerId: r.containerId,
        dungeonId: r.dungeonId,
        inventory: cloneInventory(r.inventory),
      });
    }
    return out;
  }

  importStashBaselines(
    rows: Array<{
      containerId: number;
      dungeonId: string;
      inventory: InventorySnapshot;
    }>,
  ): void {
    for (const row of rows) {
      const id = Number(row.containerId);
      if (!Number.isFinite(id) || id <= 0) continue;
      this.records.set(id, {
        containerId: id,
        dungeonId: row.dungeonId,
        status: "OK",
        inventory: cloneInventory(row.inventory),
        kind: "stash",
      });
    }
  }

  clear(): void {
    this.records.clear();
  }
}
