import type { PlayerHudState } from "../../shared/HudPayloads";

export type PlayerHudRecord = PlayerHudState & {
  userId: number;
  accountId: string;
  updatedAt: number;
};

/**
 * Estado HUD em memória por userId.
 * Não é persistência de economia/nível — apenas sessão de jogo.
 */
export class PlayerHudRepository {
  private byUserId = new Map<number, PlayerHudRecord>();

  set(userId: number, record: PlayerHudRecord): void {
    this.byUserId.set(userId, { ...record, userId, updatedAt: Date.now() });
  }

  get(userId: number): PlayerHudRecord | undefined {
    return this.byUserId.get(userId);
  }

  patch(userId: number, patch: Partial<PlayerHudState>): PlayerHudRecord | undefined {
    const current = this.byUserId.get(userId);
    if (!current) return undefined;
    const next: PlayerHudRecord = {
      ...current,
      ...patch,
      userId,
      updatedAt: Date.now(),
    };
    this.byUserId.set(userId, next);
    return next;
  }

  remove(userId: number): void {
    this.byUserId.delete(userId);
  }

  clear(): void {
    this.byUserId.clear();
  }
}
