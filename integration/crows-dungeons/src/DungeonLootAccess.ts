import type {
  DungeonLootAccessApi,
  DungeonState,
  GlobalDungeonRuntime,
} from "./types";

const MSG_ACTIVE = "Complete a dungeon para acessar este baú.";
const MSG_AWAITING_REWARDS =
  "Loot sendo preparado — tente o baú novamente.";
const MSG_RESETTING = "A dungeon está sendo reiniciada.";
const MSG_INVALID = "Este baú de dungeon está indisponível.";

function normalizeDesc(desc: string | null | undefined): string {
  return String(desc || "").trim().toLowerCase();
}

function isPlaceholderCell(desc: string): boolean {
  return !desc || desc.startsWith("replace_with_") || desc === "cell_form_desc";
}

/**
 * DungeonLootAccess — explicit stashes + cell-wide CONT protection.
 * DungeonStash = listed reward CONT; DungeonContainer = any CONT in cell.
 * V1: both share the same lock policy.
 */
export class DungeonLootAccess implements DungeonLootAccessApi {
  private readonly stashByRef = new Map<number, string>();
  private readonly cellByDungeon = new Map<string, string>();
  private readonly blockCell = new Map<string, boolean>();
  /** Lazy-discovered cell containers: containerId → dungeonId */
  private readonly cellContainers = new Map<number, string>();

  constructor(
    private readonly getRuntime: (
      dungeonId: string,
    ) => GlobalDungeonRuntime | undefined,
    private readonly onDiscover?: (
      dungeonId: string,
      containerId: number,
      kind: "stash" | "cell",
      state: DungeonState,
    ) => void,
  ) {}

  clear(): void {
    this.stashByRef.clear();
    this.cellByDungeon.clear();
    this.blockCell.clear();
    this.cellContainers.clear();
  }

  configureDungeon(
    dungeonId: string,
    opts: {
      cellDesc?: string;
      blockAllContainersInCell?: boolean;
      stashIds: number[];
    },
  ): void {
    const cell = normalizeDesc(opts.cellDesc);
    if (cell && !isPlaceholderCell(cell)) {
      this.cellByDungeon.set(dungeonId, cell);
      this.blockCell.set(dungeonId, opts.blockAllContainersInCell === true);
    } else {
      this.cellByDungeon.delete(dungeonId);
      this.blockCell.set(dungeonId, false);
    }
    for (const id of opts.stashIds) {
      this.stashByRef.set(Number(id), dungeonId);
    }
  }

  registerStashes(dungeonId: string, referenceIds: number[]): void {
    for (const id of referenceIds) {
      this.stashByRef.set(Number(id), dungeonId);
    }
  }

  /** Explicit stash reference ids for a dungeon. */
  listStashIds(dungeonId: string): number[] {
    const out: number[] = [];
    for (const [id, did] of this.stashByRef) {
      if (did === dungeonId) out.push(id);
    }
    return out;
  }

  /** Lazy-discovered cell CONT ids for a dungeon. */
  listCellContainerIds(dungeonId: string): number[] {
    const out: number[] = [];
    for (const [id, did] of this.cellContainers) {
      if (did === dungeonId) out.push(id);
    }
    return out;
  }

  resolveDungeonId(
    referenceId: number,
    worldOrCellDesc?: string | null,
  ): string | undefined {
    const id = Number(referenceId);
    const byStash = this.stashByRef.get(id);
    if (byStash) return byStash;

    const byLazy = this.cellContainers.get(id);
    if (byLazy) return byLazy;

    // Do NOT match every REFR in the cell — that locks DOOR/ACTI/FURN exits.
    // Cell-wide CONT discovery goes through observeContainer(..., "CONT").
    return undefined;
  }

  /**
   * Discover/register a protected CONT in a dungeon cell.
   * Only CONT base records are accepted (doors/activators must pass freely).
   */
  observeContainer(
    referenceId: number,
    worldOrCellDesc?: string | null,
    baseRecordType?: string | null,
  ): boolean {
    const type = String(baseRecordType || "").trim().toUpperCase();
    // Missing type kept for unit tests; runtime must pass CONT.
    if (type && type !== "CONT") return false;

    const id = Number(referenceId);
    const byStash = this.stashByRef.get(id);
    if (byStash) {
      const rt = this.getRuntime(byStash);
      if (rt && this.onDiscover) {
        this.onDiscover(byStash, id, "stash", rt.state);
      }
      return true;
    }

    const cell = normalizeDesc(worldOrCellDesc);
    if (!cell) return false;

    let dungeonId: string | undefined;
    for (const [did, dungeonCell] of this.cellByDungeon) {
      if (!this.blockCell.get(did)) continue;
      if (dungeonCell === cell) {
        dungeonId = did;
        break;
      }
    }
    if (!dungeonId) return false;

    this.cellContainers.set(id, dungeonId);
    const rt = this.getRuntime(dungeonId);
    if (rt && this.onDiscover) {
      this.onDiscover(dungeonId, id, "cell", rt.state);
    }
    return true;
  }

  isDungeonStash(referenceId: number): boolean {
    return this.stashByRef.has(Number(referenceId));
  }

  isDungeonContainer(
    referenceId: number,
    worldOrCellDesc?: string | null,
  ): boolean {
    return this.resolveDungeonId(referenceId, worldOrCellDesc) != null;
  }

  canActivateStash(referenceId: number, playerId: number): boolean {
    return this.canActivateContainer(referenceId, playerId);
  }

  canTakeFromStash(referenceId: number, playerId: number): boolean {
    return this.canTakeFromContainer(referenceId, playerId);
  }

  canPutInStash(referenceId: number, playerId: number): boolean {
    return this.canPutInContainer(referenceId, playerId);
  }

  canActivateContainer(
    referenceId: number,
    _playerId: number,
    worldOrCellDesc?: string | null,
  ): boolean {
    return this.isAllowed(referenceId, worldOrCellDesc);
  }

  canTakeFromContainer(
    referenceId: number,
    _playerId: number,
    worldOrCellDesc?: string | null,
  ): boolean {
    return this.isAllowed(referenceId, worldOrCellDesc);
  }

  canPutInContainer(
    referenceId: number,
    _playerId: number,
    worldOrCellDesc?: string | null,
  ): boolean {
    return this.isAllowed(referenceId, worldOrCellDesc);
  }

  getContainerContext(
    referenceId: number,
    worldOrCellDesc?: string | null,
  ): { dungeonId: string; generation: number; state: string } | null {
    const dungeonId = this.resolveDungeonId(referenceId, worldOrCellDesc);
    if (!dungeonId) return null;
    const rt = this.getRuntime(dungeonId);
    if (!rt) return null;
    return {
      dungeonId,
      generation: rt.generation,
      state: rt.state,
    };
  }

  getBlockedMessage(
    referenceId: number,
    worldOrCellDesc?: string | null,
  ): string | undefined {
    const dungeonId = this.resolveDungeonId(referenceId, worldOrCellDesc);
    if (!dungeonId) return undefined;
    const rt = this.getRuntime(dungeonId);
    if (!rt) return MSG_INVALID;
    if (rt.state === "ACTIVE" && rt.awaitingRewardContainers) {
      return MSG_AWAITING_REWARDS;
    }
    return messageForState(rt.state);
  }

  private isAllowed(
    referenceId: number,
    worldOrCellDesc?: string | null,
  ): boolean {
    const dungeonId = this.resolveDungeonId(referenceId, worldOrCellDesc);
    if (!dungeonId) return false;
    const rt = this.getRuntime(dungeonId);
    if (!rt) return false;
    return rt.state === "CLEARED";
  }
}

export function messageForState(state: DungeonState): string | undefined {
  switch (state) {
    case "ACTIVE":
      return MSG_ACTIVE;
    case "RESETTING":
      return MSG_RESETTING;
    case "INVALID":
      return MSG_INVALID;
    case "CLEARED":
      return undefined;
    default:
      return MSG_INVALID;
  }
}

export { MSG_ACTIVE, MSG_RESETTING, MSG_INVALID };

/** @deprecated name kept for imports */
export { DungeonLootAccess as DungeonStashRegistry };
