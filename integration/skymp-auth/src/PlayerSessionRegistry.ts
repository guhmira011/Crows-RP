export type PlayerBinding = {
  accountId: string;
  characterId: string;
  profileId: number;
  username?: string;
  characterName?: string;
  connectedAt: number;
};

export class PlayerSessionRegistry {
  private byUserId = new Map<number, PlayerBinding>();
  private byProfileId = new Map<number, number>();
  private byCharacterId = new Map<string, number>();

  set(userId: number, binding: PlayerBinding): void {
    this.byUserId.set(userId, binding);
    this.byProfileId.set(binding.profileId, userId);
    this.byCharacterId.set(binding.characterId, userId);
  }

  get(userId: number): PlayerBinding | undefined {
    return this.byUserId.get(userId);
  }

  getByProfileId(profileId: number): PlayerBinding | undefined {
    const userId = this.byProfileId.get(profileId);
    return userId === undefined ? undefined : this.byUserId.get(userId);
  }

  remove(userId: number): PlayerBinding | undefined {
    const binding = this.byUserId.get(userId);
    if (!binding) return undefined;
    this.byUserId.delete(userId);
    this.byProfileId.delete(binding.profileId);
    this.byCharacterId.delete(binding.characterId);
    return binding;
  }

  findUserIdByCharacter(characterId: string): number | undefined {
    return this.byCharacterId.get(characterId);
  }

  findUserIdByAccount(accountId: string): number | undefined {
    for (const [userId, binding] of this.byUserId) {
      if (binding.accountId === accountId) return userId;
    }
    return undefined;
  }

  clear(): void {
    this.byUserId.clear();
    this.byProfileId.clear();
    this.byCharacterId.clear();
  }
}
