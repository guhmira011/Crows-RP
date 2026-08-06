export interface ICharacterHudProvider {
  getIdentity(characterId: string): Promise<{
    characterName: string;
    /** Provisório: sem Character Level Service — default 1. */
    level: number;
  } | null>;
}

export interface IProfessionProvider {
  getProfession(characterId: string): Promise<string | null>;
}

export interface IFactionProvider {
  getFaction(characterId: string): Promise<string | null>;
}

export interface IEconomyHudProvider {
  /** Provisório até Economy Service existir. */
  getGold(characterId: string): Promise<number>;
}

export interface IHungerProvider {
  getHunger(characterId: string): Promise<number>;
}

/** Sem serviço de profissão — sempre null. */
export class NullProfessionProvider implements IProfessionProvider {
  async getProfession(_characterId: string): Promise<string | null> {
    return null;
  }
}

/** Sem serviço de facção — sempre null. */
export class NullFactionProvider implements IFactionProvider {
  async getFaction(_characterId: string): Promise<string | null> {
    return null;
  }
}

/**
 * Economy ainda não existe.
 * Retorna 0 — valor provisório documentado. NÃO deriva do inventário vanilla.
 */
export class ProvisionalEconomyHudProvider implements IEconomyHudProvider {
  async getGold(_characterId: string): Promise<number> {
    return 0;
  }
}

/**
 * Sistema de fome ainda não existe.
 * DefaultHungerProvider retorna 100 e NÃO decai / NÃO persiste.
 */
export class DefaultHungerProvider implements IHungerProvider {
  async getHunger(_characterId: string): Promise<number> {
    return 100;
  }
}

export type CharacterApiClient = {
  lookupByProfileId(profileId: number): Promise<{
    accountId: string;
    characterId: string;
    characterName: string;
    status: string;
  } | null>;
};

/**
 * Nome do personagem autenticado via Internal API (authoritative).
 * Nível: default 1 até Character State / Level Service existir.
 */
export class ApiCharacterHudProvider implements ICharacterHudProvider {
  constructor(private readonly api: CharacterApiClient) {}

  async getIdentity(characterId: string): Promise<{ characterName: string; level: number } | null> {
    // characterId já resolvido — a API de profile devolve o nome no lookup por profile.
    // Este provider recebe identity já carregada pelo HudService via api.lookup.
    void characterId;
    return null;
  }
}

export class StaticCharacterHudProvider implements ICharacterHudProvider {
  constructor(
    private readonly map: Map<string, { characterName: string; level: number }>,
  ) {}

  async getIdentity(characterId: string) {
    return this.map.get(characterId) ?? null;
  }
}
