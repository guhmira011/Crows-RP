import type { SessionBinding, SessionLookup } from "./HudService";

/**
 * Registry de sessao para offlineMode / desenvolvimento.
 * Nao substitui PlayerSessionRegistry do auth em producao.
 */
export class OfflineSessionRegistry implements SessionLookup {
  private byUserId = new Map<number, SessionBinding>();

  get(userId: number): SessionBinding | undefined {
    return this.byUserId.get(userId);
  }

  set(userId: number, binding: SessionBinding): void {
    this.byUserId.set(userId, binding);
  }

  ensure(userId: number): SessionBinding {
    const existing = this.byUserId.get(userId);
    if (existing) return existing;
    const binding: SessionBinding = {
      accountId: `offline-account-${userId}`,
      characterId: `offline-char-${userId}`,
      profileId: userId,
      characterName: `Jogador ${userId}`,
    };
    this.byUserId.set(userId, binding);
    return binding;
  }

  remove(userId: number): void {
    this.byUserId.delete(userId);
  }

  clear(): void {
    this.byUserId.clear();
  }
}
