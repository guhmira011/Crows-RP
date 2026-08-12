import type { DungeonMobContext } from "./catalogTypes";

/** O(1) lookup formId → dungeon mob context for preset runs. */
export class DungeonMobRegistry {
  private readonly byFormId = new Map<number, DungeonMobContext>();

  register(
    formId: number,
    ctx: DungeonMobContext,
  ): void {
    this.byFormId.set(Number(formId), { ...ctx });
  }

  get(formId: number): DungeonMobContext | undefined {
    return this.byFormId.get(Number(formId));
  }

  delete(formId: number): void {
    this.byFormId.delete(Number(formId));
  }

  clearDungeon(dungeonId: string, generation?: number): void {
    for (const [id, ctx] of [...this.byFormId.entries()]) {
      if (ctx.dungeonId !== dungeonId) continue;
      if (generation != null && ctx.generation !== generation) continue;
      this.byFormId.delete(id);
    }
  }

  size(): number {
    return this.byFormId.size;
  }
}
