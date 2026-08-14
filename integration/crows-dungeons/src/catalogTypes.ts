export interface CatalogVec3 {
  x: number;
  y: number;
  z: number;
}

export interface CatalogAnchor {
  referenceFormDesc: string;
  baseFormDesc: string;
  position: CatalogVec3;
  rotation: CatalogVec3;
  initiallyDisabled?: boolean;
  startsDead?: boolean;
  persistent?: boolean;
  npcEditorId?: string;
  npcName?: string;
  raceFormDesc?: string;
}

export interface CatalogCell {
  cellFormDesc: string;
  editorId?: string;
  name?: string;
  interior: boolean;
  anchors: CatalogAnchor[];
}

export interface CatalogPluginMeta {
  name: string;
  size: number;
  lastWriteTimeUtc: string;
}

export interface DungeonCatalogRoot {
  version: number;
  generatedAt: string;
  loadOrder: string[];
  plugins: CatalogPluginMeta[];
  cells: CatalogCell[];
}

/** Legacy fixed-count group (generic_skeever / fixed mode only). */
export interface DungeonPresetGroup {
  templateId: string;
  count: number;
  tier?: "NORMAL" | "ELITE" | "BOSS";
}

export interface DungeonMobPoolEntry {
  templateId: string;
  weight: number;
  maxPerRun?: number;
}

/** Theme preset: pools by rank; quantity = anchorCount. */
export interface DungeonThemePreset {
  id: string;
  theme: string;
  weight: number;
  pools: Record<string, DungeonMobPoolEntry[]>;
  minAnchors?: number;
  /** Highest difficulty id this theme may receive (default 5). */
  maximumDifficulty?: 1 | 2 | 3 | 4 | 5;
  /** Soft cap: max fraction of run that may share one templateId. */
  maxSameTemplateRatio?: number;
  enabled?: boolean;
}

export interface ExpandedDungeonMob {
  templateId: string;
  rank?: number;
  tier?: "NORMAL" | "ELITE" | "BOSS";
}

export interface DungeonPreset {
  id: string;
  /** Legacy groups — used only when pools absent (fixed fill-all). */
  groups?: DungeonPresetGroup[];
  pools?: Record<string, DungeonMobPoolEntry[]>;
  theme?: string;
  weight?: number;
  minAnchors?: number;
  maximumDifficulty?: 1 | 2 | 3 | 4 | 5;
  maxSameTemplateRatio?: number;
  enabled?: boolean;
  /**
   * @deprecated Ignored for eligibility.
   */
  requiredAnchors?: number;
  /**
   * @deprecated Difficulty is rolled globally; theme presets use maximumDifficulty.
   */
  difficulty?: 1 | 2 | 3 | 4 | 5;
}

export interface AnchorSelectionConfig {
  /** V1: take first N anchors in catalog FormDesc order for N preset mobs. */
  mode: "catalog-order";
}

export type DungeonMode = "legacy" | "preset";

export interface MonsterTemplateRef {
  templateId: string;
  baseFormId?: string | number;
  baseFormDesc?: string;
  displayName?: string;
  baseXp?: number;
  xpPerLevel?: number;
  rank?: number;
  family?: string;
}

export interface DungeonCombatApi {
  registerSpawn?(payload: {
    spawnId: string;
    templateId?: string;
    level?: number;
    encounterId?: string;
    zoneId?: string;
    baseFormDesc?: string;
    referenceFormDesc?: string;
    cellDesc?: string;
  }): Promise<unknown>;
  reportKill(payload: {
    spawnId: string;
    killerCharacterId: string;
    templateId?: string;
    monsterLevel?: number;
    encounterId?: string;
    baseFormDesc?: string;
    referenceFormDesc?: string;
    cellDesc?: string;
    killerActorFormId?: number;
  }): Promise<unknown>;
}

export interface DungeonRunMob {
  formId: number;
  templateId: string;
  anchorReference: string;
  generation: number;
  dead: boolean;
  baseFormDesc?: string;
}

export interface DungeonMobContext {
  dungeonId: string;
  generation: number;
  templateId: string;
}

export interface PendingVanillaSuppression {
  dungeonId: string;
  referenceFormDesc: string;
}
